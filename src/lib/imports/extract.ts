import { z } from "zod";
import { geminiGenerate } from "../ai/gemini";
import { isValidDate, todayInBogota } from "../format";
import { matchAccount, matchKeyword, normalizeText } from "../parser/rules";
import { nextDueFor, normalizeDaysOfMonth } from "../recurrence";
import { getAccounts, getCategories } from "../repo";
import type { AccountRow, CategoryRow, Frequency, ImportItem, ImportSummary } from "../types";

const MAX_ITEMS = 250;

export interface RecurringImportItem {
  type: "expense" | "income";
  name: string;
  amount: number;
  day_of_month: number;
  days_of_month: number[];
  frequency: Frequency;
  next_due: string;
  category_id: string | null;
  category_name: string;
  account_id: string;
  account_name: string;
  warning: string | null;
}

const RECURRING_HINT_RE =
  /\b(recurrente|recurrentes|recurrencia|gasto fijo|gastos fijos|pago fijo|pagos fijos|se paga|se pagan|cada mes|mensual|mensuales|mensualidad|todos los meses|al mes|mes a mes)\b/;

/** Detecta si el usuario pidió guardar el contenido como gastos/ingresos recurrentes. */
export function isRecurringRequest(hint?: string | null): boolean {
  if (!hint) return false;
  return RECURRING_HINT_RE.test(normalizeText(hint));
}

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
    "- OBEDECE las instrucciones del usuario (contexto adicional) por encima de lo que muestre la fuente: si pide ignorar fechas, excluir secciones, cambiar montos o filtrar conceptos, hazlo exactamente.",
    "- Si un renglón está tachado, borroso o claramente ilegible, omitelo o márcalo con warning y no inventes el monto.",
    "- Si la fuente no contiene ningún movimiento financiero claro, devuelve {\"items\":[]}.",
    "",
    "Devuelve SOLO un objeto JSON válido (sin markdown) con esta forma exacta:",
    `{"items":[{"type":"expense","amount":3500,"description":"Café","occurred_on":"${today}","category":"Alimentación","account":"Efectivo","warning":null}]}`,
  ].join("\n");

  const promptParts: string[] = ["Extrae los movimientos de esta fuente y devuelve el JSON solicitado."];
  if (input.hint) {
    promptParts.push(
      `Instrucciones del usuario (OBLIGATORIAS, respétalas aunque contradigan lo que muestra la fuente):\n${input.hint.slice(0, 800)}`,
    );
  }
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

const RawRecurringItemSchema = z.object({
  type: z.string().optional().nullable(),
  amount: z.union([z.number(), z.string()]),
  name: z.string().optional().nullable(),
  description: z.string().optional().nullable(),
  day_of_month: z.union([z.number(), z.string()]).optional().nullable(),
  days_of_month: z.union([z.array(z.union([z.number(), z.string()])), z.string()]).optional().nullable(),
  frequency: z.string().optional().nullable(),
  category: z.string().optional().nullable(),
  account: z.string().optional().nullable(),
  warning: z.string().optional().nullable(),
});

const RawRecurringPayloadSchema = z.object({
  items: z.array(RawRecurringItemSchema),
});

type RawRecurringItem = z.infer<typeof RawRecurringItemSchema>;

function parseRawJson(text: string): unknown {
  const cleaned = text.trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        // se maneja abajo
      }
    }
    throw new ImportExtractionError(
      "No pude interpretar el contenido extraído. Inténtalo de nuevo o prueba con un archivo más claro.",
    );
  }
}

function parseDayOfMonth(value: number | string | null | undefined): number {
  const n = typeof value === "number" ? value : Number(String(value || "").replace(/[^\d]/g, ""));
  if (!Number.isFinite(n)) return 1;
  return Math.min(28, Math.max(1, Math.round(n)));
}

function parseFrequency(value: string | null | undefined): Frequency {
  const norm = normalizeText(value || "");
  if (/\b(semanal|cada semana|semanas?)\b/.test(norm)) return "weekly";
  if (/\b(quincenal|cada quincena|quincenas?)\b/.test(norm)) return "biweekly";
  if (/\b(anual|anuales|cada ano|al ano)\b/.test(norm)) return "yearly";
  return "monthly";
}

function normalizeRecurringItems(
  rawItems: RawRecurringItem[],
  categories: CategoryRow[],
  accounts: AccountRow[],
  today: string,
): RecurringImportItem[] {
  if (!accounts.length) {
    throw new ImportExtractionError("No tienes cuentas configuradas para asignar los recurrentes.");
  }
  const items: RecurringImportItem[] = [];
  for (const raw of rawItems.slice(0, MAX_ITEMS)) {
    const type = raw.type === "income" ? "income" : raw.type === "expense" ? "expense" : "expense";
    const amount = parseAmount(raw.amount);
    if (amount === null || amount > 1_000_000_000_000) continue;
    const name = (raw.name || raw.description || "").replace(/\s+/g, " ").trim().slice(0, 100) || "Recurrente";
    const warnings: string[] = [];
    if (raw.warning && raw.warning.trim()) warnings.push(raw.warning.trim().slice(0, 140));

    let days: number[] = [];
    if (Array.isArray(raw.days_of_month)) {
      days = normalizeDaysOfMonth(raw.days_of_month.map((value) => parseDayOfMonth(value)));
    } else if (typeof raw.days_of_month === "string" && raw.days_of_month.trim()) {
      days = normalizeDaysOfMonth((raw.days_of_month.match(/\d{1,2}/g) ?? []).map((value) => parseDayOfMonth(value)));
    }
    if (!days.length) days = [parseDayOfMonth(raw.day_of_month)];
    const day = days[0];
    const frequency = parseFrequency(raw.frequency);
    const categoryResult = resolveCategory(raw.category, name, type, categories);
    if (!categoryResult.exact) {
      warnings.push(
        `Categoría "${(raw.category || "").slice(0, 40)}" no encontrada; se usó "${categoryResult.category?.name || "Sin categoría"}"`,
      );
    }
    const accountResult = resolveAccount(raw.account, name, accounts);
    if (!accountResult.exact) {
      warnings.push(
        `Cuenta "${(raw.account || "").slice(0, 40)}" no encontrada; se usó "${accountResult.account?.name || "Cuenta"}"`,
      );
    }

    items.push({
      type,
      name,
      amount: Math.round(amount * 100) / 100,
      day_of_month: day,
      days_of_month: days,
      frequency,
      next_due: nextDueFor(frequency, frequency === "monthly" ? days : null, today),
      category_id: categoryResult.category?.id ?? null,
      category_name: categoryResult.category?.name ?? "Sin categoría",
      account_id: accountResult.account!.id,
      account_name: accountResult.account!.name,
      warning: warnings.length ? warnings.join(" · ") : null,
    });
  }

  // Agrupa conceptos repetidos con mismo nombre/tipo/monto/frecuencia en una sola regla con varios días.
  const grouped = new Map<string, RecurringImportItem>();
  for (const item of items) {
    const key = `${normalizeText(item.name)}|${item.type}|${item.amount}|${item.frequency}`;
    const existing = grouped.get(key);
    if (!existing) {
      grouped.set(key, item);
      continue;
    }
    const mergedDays = normalizeDaysOfMonth([...(existing.days_of_month ?? []), ...(item.days_of_month ?? [])]);
    existing.days_of_month = mergedDays;
    existing.day_of_month = mergedDays[0];
    existing.next_due = nextDueFor(existing.frequency, existing.frequency === "monthly" ? mergedDays : null, today);
    if (item.warning) {
      existing.warning = existing.warning ? `${existing.warning} · ${item.warning}` : item.warning;
    }
  }
  return Array.from(grouped.values());
}

/**
 * Extrae conceptos recurrentes (no movimientos históricos) desde texto, imagen o audio.
 * Respeta las instrucciones del usuario: días de pago, filtros de secciones, ignorar fechas, etc.
 */
export async function extractRecurringItems(input: ImportExtractionInput): Promise<RecurringImportItem[]> {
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
      ? "un archivo Excel/CSV"
      : input.kind === "image"
        ? "una foto de un cuadro, cuaderno o lista"
        : "una nota de voz";

  const system = [
    "Eres un asistente experto en extraer GASTOS E INGRESOS RECURRENTES (pagos fijos, suscripciones, arriendos, servicios, cuotas, mensualidades) para una app de finanzas personales en Colombia (COP, zona America/Bogota).",
    `Fecha actual: ${today}. Moneda: COP (pesos colombianos). Fuente: ${sourceLabel}.`,
    "",
    "Cuentas disponibles: " + (accountNames || "(ninguna)"),
    "Categorías de gasto disponibles: " + (expenseCats || "(ninguna)"),
    "Categorías de ingreso disponibles: " + (incomeCats || "(ninguna)"),
    "",
    "Reglas obligatorias:",
    "- El usuario pidió guardar estos conceptos como RECURRENTES. Devuelve una fila por cada concepto recurrente; NO son movimientos históricos.",
    "- OBEDECE con prioridad las instrucciones del usuario: filtros de secciones (por ejemplo \"de los WANTS solo toma Espacio\"), días de pago por concepto, ignorar fechas del cuadro, excluir o incluir filas, etc. Si el usuario dice ignorar las fechas del cuadro, NO uses esas fechas.",
    "- NO extraigas filas que el usuario pidió excluir o que estén en secciones ignoradas.",
    "- Para los días de pago (1 a 28): si el usuario indica uno o varios días para un concepto, usa days_of_month con la lista de días (ej. [1, 15]). Si no se indicó fecha para un concepto, usa [1]. Si un mismo concepto se paga en dos días distintos, devuélvelo como UNA SOLA fila con days_of_month con ambos días (NO como dos filas).",
    "- Montos en COP sin decimales salvo centavos. \"20k\" = 20000, \"1.5M\" = 1500000, \"3.500\" = 3500.",
    "- type: \"expense\" si es un pago/salida recurrente; \"income\" si es un ingreso recurrente (nómina, arriendo recibido, etc.).",
    "- name: concepto corto y claro en español (máximo 80 caracteres).",
    "- category y account deben ser el nombre EXACTO de una de las listas, o null si no se puede determinar.",
    "- frequency: monthly por defecto; weekly, biweekly o yearly solo si el usuario lo indica explícitamente.",
    "- warning: nota breve solo si hay algo dudoso (monto faltante/ilegible, día ajustado porque era mayor a 28, etc.); si no, null.",
    "- Si no hay conceptos recurrentes claros, devuelve {\"items\":[]}.",
    "",
    "Devuelve SOLO un objeto JSON válido (sin markdown) con esta forma exacta:",
    `{"items":[{"type":"expense","name":"Arriendo","amount":800000,"days_of_month":[1],"frequency":"monthly","category":"Hogar","account":"Efectivo","warning":null},{"type":"expense","name":"Motilada","amount":18000,"days_of_month":[1,15],"frequency":"monthly","category":"Otros gastos","account":"Efectivo","warning":null}]}`,
  ].join("\n");

  const promptParts: string[] = [
    "Extrae los conceptos recurrentes de esta fuente y devuelve el JSON solicitado.",
  ];
  if (input.hint) {
    promptParts.push(
      `Instrucciones del usuario (OBLIGATORIAS, tienen prioridad sobre lo que muestre la fuente):\n${input.hint.slice(0, 1200)}`,
    );
  }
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

  const parsed = parseRawJson(raw);
  const result = RawRecurringPayloadSchema.safeParse(parsed);
  if (!result.success) {
    throw new ImportExtractionError(
      "No pude interpretar los recurrentes extraídos. Inténtalo de nuevo o prueba con un contenido más claro.",
    );
  }
  return normalizeRecurringItems(result.data.items, categories, accounts, today);
}
