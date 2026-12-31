import { z } from "zod";
import { geminiGenerate } from "../ai/gemini";
import { isValidDate, todayInBogota } from "../format";
import { matchAccount, matchKeyword, normalizeText } from "../parser/rules";
import { getAccounts, getCategories } from "../repo";
import type { AccountRow, CategoryRow, ImportItem, ImportSummary } from "../types";

const MAX_ITEMS = 250;

export class ImportExtractionError extends Error {
  userMessage: string;

  constructor(userMessage: string, technical?: string) {
    super(technical || userMessage);
    this.name = "ImportExtractionError";
    this.userMessage = userMessage;
  }
}

export interface ImportExtractionBase {
  userId: number;
  firstName: string;
  hint?: string | null;
  filename?: string | null;
}

export type ImportExtractionInput =
  | (ImportExtractionBase & { kind: "text"; text: string })
  | (ImportExtractionBase & { kind: "image"; base64: string; mimeType: string })
  | (ImportExtractionBase & { kind: "audio"; base64: string; mimeType: string });

const RawItemSchema = z.object({
  type: z.string(),
  amount: z.union([z.number(), z.string()]),
  description: z.string().optional().nullable(),
  occurred_on: z.string().optional().nullable(),
  category: z.string().optional().nullable(),
  account: z.string().optional().nullable(),
  warning: z.string().optional().nullable(),
});

const RawPayloadSchema = z.object({
  items: z.array(RawItemSchema),
});

type RawItem = z.infer<typeof RawItemSchema>;

function parseAmount(value: number | string): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) && value > 0 ? value : null;
  }
  const cleaned = value.trim().replace(/[^\d.,-]/g, "");
  if (!cleaned) return null;
  let normalized = cleaned;
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(cleaned)) {
    normalized = cleaned.replace(/\./g, "").replace(",", ".");
  } else if (/^\d+,\d{1,2}$/.test(cleaned)) {
    normalized = cleaned.replace(",", ".");
  }
  const amount = Number(normalized);
  return Number.isFinite(amount) && amount > 0 ? amount : null;
}

function resolveCategory(
  name: string | null | undefined,
  description: string,
  type: "expense" | "income",
  categories: CategoryRow[],
): { category: CategoryRow | null; exact: boolean } {
  const target = normalizeText(name || "");
  if (target) {
    const exact = categories.find((c) => c.kind === type && normalizeText(c.name) === target);
    if (exact) return { category: exact, exact: true };
  }
  if (description) {
    const byKeyword = matchKeyword(description, categories, type).category;
    if (byKeyword) return { category: byKeyword, exact: !name };
  }
  const fallback = categories.find((c) => c.kind === type && c.name.startsWith("Otros")) ?? null;
  return { category: fallback, exact: !name };
}

function resolveAccount(
  name: string | null | undefined,
  description: string,
  accounts: AccountRow[],
): { account: AccountRow | null; exact: boolean } {
  if (name) {
    const byAlias = matchAccount(name, accounts);
    if (byAlias) return { account: byAlias, exact: true };
    const target = normalizeText(name);
    const exact = accounts.find((a) => normalizeText(a.name) === target);
    if (exact) return { account: exact, exact: true };
  }
  if (description) {
    const byDescription = matchAccount(description, accounts);
    if (byDescription) return { account: byDescription, exact: !name };
  }
  const fallback = accounts.find((a) => normalizeText(a.name) === "efectivo") ?? accounts[0] ?? null;
  return { account: fallback, exact: !name };
}

export function summarizeImport(items: ImportItem[]): ImportSummary {
  const summary: ImportSummary = {
    count: items.length,
    incomeCount: 0,
    incomeTotal: 0,
    expenseCount: 0,
    expenseTotal: 0,
    warnings: 0,
  };
  for (const item of items) {
    if (item.type === "income") {
      summary.incomeCount++;
      summary.incomeTotal += item.amount;
    } else {
      summary.expenseCount++;
      summary.expenseTotal += item.amount;
    }
    if (item.warning) summary.warnings++;
  }
  summary.incomeTotal = Math.round(summary.incomeTotal * 100) / 100;
  summary.expenseTotal = Math.round(summary.expenseTotal * 100) / 100;
  return summary;
}

function normalizeItems(
  rawItems: RawItem[],
  categories: CategoryRow[],
  accounts: AccountRow[],
  today: string,
): ImportItem[] {
  if (!accounts.length) {
    throw new ImportExtractionError("No tienes cuentas configuradas para asignar los movimientos.");
  }

  const items: ImportItem[] = [];
  for (const raw of rawItems.slice(0, MAX_ITEMS)) {
    const type = raw.type === "income" ? "income" : raw.type === "expense" ? "expense" : null;
    if (!type) continue;
    const amount = parseAmount(raw.amount);
    if (amount === null || amount > 1_000_000_000_000) continue;

    const description = (raw.description || "").replace(/\s+/g, " ").trim().slice(0, 200) || "Movimiento importado";
    const warnings: string[] = [];
    if (raw.warning && raw.warning.trim()) warnings.push(raw.warning.trim().slice(0, 140));

    let occurredOn = (raw.occurred_on || "").trim();
    if (!isValidDate(occurredOn)) {
      occurredOn = today;
      warnings.push("Fecha no clara; se usó la fecha de hoy");
    }

    const categoryResult = resolveCategory(raw.category, description, type, categories);
    if (!categoryResult.exact) {
      warnings.push(
        `Categoría "${(raw.category || "").slice(0, 40)}" no encontrada; se usó "${categoryResult.category?.name || "Sin categoría"}"`,
      );
    }

    const accountResult = resolveAccount(raw.account, description, accounts);
    if (!accountResult.exact) {
      warnings.push(
        `Cuenta "${(raw.account || "").slice(0, 40)}" no encontrada; se usó "${accountResult.account?.name || "Cuenta"}"`,
      );
    }

    items.push({
      type,
      amount: Math.round(amount * 100) / 100,
      description,
      occurred_on: occurredOn,
      category_id: categoryResult.category?.id ?? null,
      category_name: categoryResult.category?.name ?? "Sin categoría",
      account_id: accountResult.account!.id,
      account_name: accountResult.account!.name,
      confidence: warnings.length ? 0.6 : 0.95,
      warning: warnings.length ? warnings.join(" · ") : null,
    });
  }
  return items;
}

function parsePayload(text: string): RawItem[] {
  const cleaned = text.trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        parsed = JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        throw new ImportExtractionError("No pude interpretar el contenido extraído. Inténtalo de nuevo o prueba con un archivo más claro.");
      }
    } else {
      throw new ImportExtractionError("No pude interpretar el contenido extraído. Inténtalo de nuevo o prueba con un archivo más claro.");
    }
  }
  const result = RawPayloadSchema.safeParse(parsed);
  if (!result.success) {
    throw new ImportExtractionError("No pude interpretar el contenido extraído. Inténtalo de nuevo o prueba con un archivo más claro.");
  }
  return result.data.items;
}

/** Extrae y normaliza movimientos desde texto (Excel/CSV), imagen o audio usando Gemini. */
export async function extractImportItems(input: ImportExtractionInput): Promise<ImportItem[]> {
  const today = todayInBogota();
  const [accounts, categories] = await Promise.all([
    getAccounts(input.userId),
    getCategories(input.userId),
  ]);

  const expenseCats = categories.filter((c) => c.kind === "expense").map((c) => c.name).join(", ");
  const incomeCats = categories.filter((c) => c.kind === "income").map((c) => c.name).join(", ");
  const accountNames = accounts.map((a) => a.name).join(", ");
  const sourceLabel =
    input.kind === "text"
      ? "un archivo Excel/CSV con movimientos"
      : input.kind === "image"
        ? "una foto de un cuaderno o lista escrita a mano"
        : "una nota de voz donde la persona cuenta sus gastos o ingresos";

  const system = [
    `Eres un asistente experto en extraer movimientos financieros para una app de finanzas personales en Colombia (COP, zona America/Bogota).`,
    `Fecha actual: ${today}. Moneda: COP (pesos colombianos).`,
    `Fuente: ${sourceLabel}.`,
    "",
    "Cuentas disponibles: " + (accountNames || "(ninguna)"),
    "Categorías de gasto disponibles: " + (expenseCats || "(ninguna)"),
    "Categorías de ingreso disponibles: " + (incomeCats || "(ninguna)"),
    "",
    "Reglas:",
    "- Extrae TODOS los movimientos claros (gastos e ingresos). No inventes cifras ni filas.",
    "- Ignora totales, subtotales, saldos, encabezados, títulos, filas vacías o notas que no sean movimientos.",
    "- Montos en COP sin decimales salvo que el origen muestre centavos. \"20k\" = 20000, \"1.5M\" = 1500000, \"3.500\" = 3500.",
    "- type: \"income\" si entra dinero (nómina, sueldo, venta, pago recibido, devolución, rendimientos); \"expense\" si sale dinero (compra, pago, gasto, retiro, servicio).",
    "- Fechas en YYYY-MM-DD. Si solo hay día y mes, usa el año actual (o el más razonable si es claramente del año pasado). Si no hay fecha, usa " + today + " y agrega warning \"Sin fecha en el origen\".",
    "- description: texto corto y claro en español (máximo 80 caracteres). Si la descripción original es larga, resúmela.",
    "- category y account deben ser el nombre EXACTO de una de las listas, o null si no se puede determinar.",
    "- warning: nota breve en español solo si hay algo dudoso (fecha faltante, monto ilegible, moneda distinta, categoría/cuenta ambigua); si no, null.",
    "- Si un renglón está tachado, borroso o claramente ilegible, omitelo o márcalo con warning y no inventes el monto.",
    "- Si la fuente no contiene ningún movimiento financiero claro, devuelve {\"items\":[]}.",
    "",
    "Devuelve SOLO un objeto JSON válido (sin markdown) con esta forma exacta:",
    `{"items":[{"type":"expense","amount":3500,"description":"Café","occurred_on":"${today}","category":"Alimentación","account":"Efectivo","warning":null}]}`,
  ].join("\n");

  const promptParts: string[] = ["Extrae los movimientos de esta fuente y devuelve el JSON solicitado."];
  if (input.hint) promptParts.push(`Contexto adicional del usuario: ${input.hint.slice(0, 500)}`);
  if (input.kind === "text") {
    promptParts.push(`Archivo: ${input.filename || "datos"}\n---\n${input.text}\n---`);
  }

  const raw = await geminiGenerate({
    system,
    prompt: promptParts.join("\n\n"),
    temperature: 0.1,
    maxOutputTokens: 8192,
    timeoutMs: 45_000,
    responseMimeType: "application/json",
    attachments:
      input.kind === "image" || input.kind === "audio"
        ? [{ mimeType: input.mimeType, data: input.base64 }]
        : undefined,
  });

  const rawItems = parsePayload(raw);
  return normalizeItems(rawItems, categories, accounts, today);
}
