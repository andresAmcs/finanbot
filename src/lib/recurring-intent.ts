import { matchAccount, matchKeyword, normalizeText, parseWithRules } from "./parser/rules";
import { nextDueFor } from "./recurring";
import type { AccountRow, CategoryRow, Frequency } from "./types";

export interface RecurringIntent {
  name: string;
  type: "expense" | "income";
  amount: number;
  accountId: string;
  accountName: string;
  categoryId: string | null;
  categoryName: string;
  frequency: Frequency;
  dayOfMonth: number | null;
  nextDue: string;
}

const RECURRENCE_PHRASES: Array<{ frequency: Frequency; regex: RegExp }> = [
  { frequency: "biweekly", regex: /\b(cada quincena|quincenal|quincenas)\b/ },
  { frequency: "weekly", regex: /\b(cada semana|semanal|semanales|semanas)\b/ },
  { frequency: "yearly", regex: /\b(cada ano|anual|anuales|al ano|una vez al ano)\b/ },
  { frequency: "monthly", regex: /\b(cada mes|mensual|mensuales|al mes|todos los meses|mes a mes)\b/ },
];

function clampDay(day: number): number {
  if (!Number.isFinite(day)) return 1;
  return Math.min(28, Math.max(1, Math.round(day)));
}

/**
 * Detecta intenciones tipo "arriendo 1.200.000 cada mes el día 5".
 * Devuelve null si no hay frase de recurrencia o si el tipo no es claro.
 */
export function detectRecurringIntent(
  text: string,
  accounts: AccountRow[],
  categories: CategoryRow[],
  today: string,
): RecurringIntent | null {
  const norm = normalizeText(text);
  const match = RECURRENCE_PHRASES.find((item) => item.regex.test(norm));
  if (!match) return null;

  const frequency = match.frequency;
  const cleaned = text
    .replace(/\b(cada\s+quincena|quincenal(?:es)?|quincenas?)\b/gi, " ")
    .replace(/\b(cada\s+semana|semanal(?:es)?|semanas?)\b/gi, " ")
    .replace(/\b(cada\s+año|cada\s+ano|anual(?:es)?|al\s+año|al\s+ano)\b/gi, " ")
    .replace(/\b(cada\s+mes|mensual(?:es)?|al\s+mes|todos\s+los\s+meses|mes\s+a\s+mes)\b/gi, " ")
    .replace(/\b(?:el\s+|los\s+)?(?:d[ií]a|d[ií]as)\s+\d{1,2}\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

  const parsed = parseWithRules(cleaned || text, { accounts, categories, today });
  if (!parsed.amount || parsed.amount <= 0) return null;
  if (parsed.typeUncertain || parsed.type === "transfer") return null;
  if (!accounts.length) return null;

  const account =
    (parsed.accountName ? matchAccount(parsed.accountName, accounts) : null) ?? accounts[0];
  const categoryMatch =
    matchKeyword(parsed.description, categories, parsed.type).category ??
    categories.find((c) => c.kind === parsed.type && c.name.startsWith("Otros")) ??
    categories.find((c) => c.kind === parsed.type) ??
    null;

  const dayMatch = norm.match(/\b(?:el\s+|los\s+)?dia\s+(\d{1,2})\b/);
  const todayDay = Number(today.slice(8, 10)) || 1;
  const day = clampDay(dayMatch ? Number(dayMatch[1]) : todayDay);
  const dayOfMonth = frequency === "monthly" ? day : null;

  return {
    name: parsed.description || categoryMatch?.name || "Recurrente",
    type: parsed.type,
    amount: parsed.amount,
    accountId: account.id,
    accountName: account.name,
    categoryId: categoryMatch?.id ?? null,
    categoryName: categoryMatch?.name ?? "Sin categoría",
    frequency,
    dayOfMonth,
    nextDue: nextDueFor(frequency, dayOfMonth, today),
  };
}
