import { z } from "zod";
import { env } from "../env";
import { addDays, isValidDate, todayInBogota } from "../format";
import type { AccountRow, CategoryRow } from "../types";

const LlmSchema = z.object({
  type: z.enum(["expense", "income", "transfer"]),
  amount: z.number().positive(),
  description: z.string().min(1),
  occurred_on: z.string(),
  category: z.string().nullable().optional(),
  account: z.string().nullable().optional(),
  to_account: z.string().nullable().optional(),
});

export interface LlmContext {
  accounts: AccountRow[];
  categories: CategoryRow[];
  today?: string;
}

/**
 * Refuerzo opcional con Gemini (capa gratuita). Se usa solo cuando las reglas
 * no confían lo suficiente y el usuario activó GEMINI_API_KEY + llm_enabled.
 */
export async function parseWithLLM(text: string, ctx: LlmContext): Promise<z.infer<typeof LlmSchema> | null> {
  const apiKey = env.geminiApiKey();
  if (!apiKey) return null;

  const today = ctx.today ?? todayInBogota();
  const categories = ctx.categories.map((c) => `${c.name} (${c.kind})`).join(", ");
  const accounts = ctx.accounts.map((a) => a.name).join(", ");

  const prompt = `Eres un asistente que extrae movimientos financieros de mensajes en español de Colombia.
Hoy es ${today} (hora de Bogotá, zona America/Bogota). Moneda: COP (pesos colombianos).

Categorías disponibles: ${categories}
Cuentas disponibles: ${accounts}

Reglas:
- Montos en COP sin decimales salvo que el usuario escriba explícitamente centavos. "20k" = 20000, "1.5M" = 1500000, "3.500" = 3500.
- "ayer" = ${addDays(today, -1)}, "hoy" = ${today}. Fecha en YYYY-MM-DD.
- type: "income" si recibe dinero (nómina, sueldo, venta, devolución); "transfer" si mueve entre dos cuentas; "expense" en los demás casos.
- description: texto corto y claro en español (ej. "Café", " arriendo", "Nómina").
- category y account deben ser el nombre EXACTO de una de las listas, o null si no se puede determinar.
- Devuelve SOLO un objeto JSON válido con claves: type, amount, description, occurred_on, category, account, to_account.

Ejemplos:
"Café 3.500 nequi" -> {"type":"expense","amount":3500,"description":"Café","occurred_on":"${today}","category":"Alimentación","account":"Nequi / Daviplanta","to_account":null}
"me pagaron la nómina ayer 4.200.000" -> {"type":"income","amount":4200000,"description":"Nómina","occurred_on":"${today}","category":"Ingresos","account":"Tarjeta débito","to_account":null}

Mensaje del usuario: ${text}`;

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(env.geminiModel())}:generateContent?key=${apiKey}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: "application/json", temperature: 0 },
    }),
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) return null;
  const payload = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const raw = payload.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!raw) return null;

  try {
    const parsed = LlmSchema.parse(JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, "")));
    if (!isValidDate(parsed.occurred_on)) parsed.occurred_on = today;
    return parsed;
  } catch {
    return null;
  }
}
