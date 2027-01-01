import { ACCOUNT_ALIASES, DEFAULT_CATEGORIES } from "../defaults";
import { addDays, todayInBogota } from "../format";
import type { AccountRow, CategoryRow, ParsedTransaction, TransactionType } from "../types";

export function normalizeText(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[¿?¡!.,;:]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const NUMBER_RE =
  /(?:\$\s*|COP\s*)?(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+[.,]\d{1,2}|\d+)\s*(k|mil|m|millones)?/gi;

/** Extrae montos en formato colombiano: $1.200.000, 3500, 3.500, 45,50, 20k, 1.5M */
export function extractAmounts(text: string): Array<{ value: number; raw: string; start: number; end: number }> {
  const results: Array<{ value: number; raw: string; start: number; end: number }> = [];
  const dateLike = /^\d{1,4}[-/]\d{1,2}([-/]\d{1,4})?$/;

  for (const match of text.matchAll(NUMBER_RE)) {
    const raw = match[0];
    const num = match[1];
    const suffix = (match[2] || "").toLowerCase();
    const before = text.slice(Math.max(0, match.index! - 1), match.index!);
    const after = text.slice(match.index! + raw.length, match.index! + raw.length + 1);
    // Ignorar fechas (12/03/2026, 2026-03-12) y horas (20:30)
    if (dateLike.test(num) || before === "/" || after === "/" || before === "-" || after === ":") {
      continue;
    }

    let value: number;
    if (num.includes(",") && num.includes(".")) {
      value = Number(num.replace(/\./g, "").replace(",", "."));
    } else if (num.includes(",")) {
      value = Number(num.replace(",", "."));
    } else if (/^\d{1,3}(\.\d{3})+$/.test(num)) {
      value = Number(num.replace(/\./g, ""));
    } else {
      value = Number(num);
    }
    if (!Number.isFinite(value) || value <= 0) continue;

    if (suffix === "k" || suffix === "mil") value *= 1_000;
    if (suffix === "m" || suffix === "millones") value *= 1_000_000;

    results.push({ value: Math.round(value * 100) / 100, raw, start: match.index!, end: match.index! + raw.length });
  }
  return results;
}

const WEEKDAYS: Record<string, number> = {
  domingo: 0,
  lunes: 1,
  martes: 2,
  miercoles: 3,
  jueves: 4,
  viernes: 5,
  sabado: 6,
};

export function extractDate(text: string, today: string): { date: string; raw: string } | null {
  const norm = normalizeText(text);

  if (/\bhoy\b/.test(norm)) return { date: today, raw: "hoy" };
  if (/\bay er\b|\bayer\b/.test(norm)) return { date: addDays(today, -1), raw: "ayer" };
  if (/\banteayer\b/.test(norm)) return { date: addDays(today, -2), raw: "anteayer" };
  if (/\bpasado manana\b/.test(norm)) return { date: addDays(today, 2), raw: "pasado mañana" };
  if (/\bmanana\b/.test(norm)) return { date: addDays(today, 1), raw: "mañana" };

  const hace = norm.match(/\bhace\s+(\d+)\s+dias?\b/);
  if (hace) return { date: addDays(today, -Number(hace[1])), raw: hace[0] };

  const iso = text.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (iso) return { date: iso[1], raw: iso[1] };

  const slash = text.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
  if (slash) {
    const day = Number(slash[1]);
    const month = Number(slash[2]);
    let year = slash[3] ? Number(slash[3]) : Number(today.slice(0, 4));
    if (slash[3] && year < 100) year += 2000;
    const formatted = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    return { date: formatted, raw: slash[0] };
  }

  const weekday = norm.match(/\b(?:el\s+)?(domingo|lunes|martes|miercoles|jueves|viernes|sabado)\b/);
  if (weekday) {
    const target = WEEKDAYS[weekday[1]];
    const [y, m, d] = today.split("-").map(Number);
    const current = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    const diff = (current - target + 7) % 7;
    return { date: addDays(today, -diff), raw: weekday[0] };
  }
  return null;
}

const INCOME_WORDS = [
  "recibi", "cobre", "cobro", "ingreso", "nomina", "sueldo", "salario", "gane",
  "venta", "devolucion", "reembolso", "me pagaron", "me depositaron", "consignacion",
  "intereses", "dividendo", "freelance", "contrato", "abono recibido",
  "me dieron", "me dio", "me regalo", "me devolvio", "me devolvieron", "me consigno", "me consignaron",
];
const EXPENSE_WORDS = [
  "pague", "gaste", "compre", "costo", "me cobraron", "saque", "retire", "envie",
  "transferi", "pase", "pago", "gasto",
];
const ACTION_VERBS = [
  "pague", "gaste", "compre", "costo", "recibi", "cobre", "cobro", "gane", "pago",
  "gasto", "ingreso", "me cobraron", "me pagaron", "me depositaron", "saque", "retire",
  "envie", "transferi", "transfieri", "pase", "movi", "deje", "use", "hice",
];

export function matchKeyword(
  text: string,
  categories: CategoryRow[],
  kind: "expense" | "income",
): { category: CategoryRow | null; matched: string | null; score: number } {
  const norm = normalizeText(text);
  let best: { category: CategoryRow; matched: string; score: number } | null = null;

  for (const cat of categories) {
    if (cat.kind !== kind) continue;
    const keywords = [...(cat.keywords || []), normalizeText(cat.name)];
    for (const word of keywords) {
      const w = normalizeText(word);
      if (w.length < 3) continue;
      if (norm.includes(w)) {
        const score = w.length;
        if (!best || score > best.score) {
          best = { category: cat, matched: w, score };
        }
      }
    }
  }
  return best ?? { category: null, matched: null, score: 0 };
}

export function matchAccount(text: string, accounts: AccountRow[]): AccountRow | null {
  const norm = normalizeText(text);
  let best: { account: AccountRow; score: number } | null = null;

  for (const account of accounts) {
    const aliases = [
      normalizeText(account.name),
      ...(ACCOUNT_ALIASES[account.name] || []).map(normalizeText),
    ];
    for (const alias of aliases) {
      if (alias.length < 3) continue;
      if (norm.includes(alias) && (!best || alias.length > best.score)) {
        best = { account, score: alias.length };
      }
    }
  }
  return best?.account ?? null;
}

const VOWEL_CLASSES: Record<string, string> = {
  a: "[aáàâä]",
  e: "[eéèêë]",
  i: "[iíìîï]",
  o: "[oóòôö]",
  u: "[uúùûü]",
};

function removeAccentInsensitive(text: string, token: string): string {
  const norm = token
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();
  if (!norm) return text;
  const pattern = norm
    .split("")
    .map((ch) => VOWEL_CLASSES[ch] || ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("");
  return text.replace(
    new RegExp(`(?<![a-zA-ZáéíóúñÁÉÍÓÚÑ])${pattern}(?![a-zA-ZáéíóúñÁÉÍÓÚÑ])`, "gi"),
    " ",
  );
}

function cleanDescription(
  text: string,
  removals: string[],
  fallback: string,
): string {
  let result = text;
  for (const token of removals.sort((a, b) => b.length - a.length)) {
    if (token) result = removeAccentInsensitive(result, token);
  }
  result = result
    .replace(/[¿?¡!$,\n]/g, " ")
    .replace(/\b(de|del|la|las|los|el|en|con|por|para|a|al|un|una|unos|unas|mi|mis)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!result || result.length < 2) return fallback;
  return result.charAt(0).toUpperCase() + result.slice(1);
}

export interface RuleContext {
  accounts: AccountRow[];
  categories: CategoryRow[];
  today?: string;
}

/**
 * Detecta gasto/ingreso solo si hay una señal clara:
 * 1) verbo/palabra explícita (pagué, recibí, nómina...), 
 * 2) si no hay verbo, una categoría con palabra clave clara (café, taxi, arriendo...).
 * Si no hay señal o hay señales opuestas, marca uncertain para preguntar al usuario.
 */
function detectType(
  norm: string,
  text: string,
  categories: CategoryRow[],
): { type: "expense" | "income"; uncertain: boolean } {
  const incomeWord = INCOME_WORDS.some((w) => norm.includes(w));
  const expenseWord = EXPENSE_WORDS.some((w) => norm.includes(w));
  if (incomeWord && !expenseWord) return { type: "income", uncertain: false };
  if (expenseWord && !incomeWord) return { type: "expense", uncertain: false };
  if (incomeWord && expenseWord) return { type: "expense", uncertain: true };

  const expenseCategory = matchKeyword(text, categories, "expense").category;
  const incomeCategory = matchKeyword(text, categories, "income").category;
  if (expenseCategory && !incomeCategory) return { type: "expense", uncertain: false };
  if (incomeCategory && !expenseCategory) return { type: "income", uncertain: false };
  return { type: "expense", uncertain: true };
}

/** Parser principal basado en reglas, sin dependencias externas ni costes. */
export function parseWithRules(text: string, ctx: RuleContext): ParsedTransaction {
  const today = ctx.today ?? todayInBogota();
  const norm = normalizeText(text);
  const amounts = extractAmounts(text);
  const dateFound = extractDate(text, today);
  // Transferencia: "transferí 50000 de efectivo a nequi"
  const transferVerb = /\b(transferi|transfieri|pase|movi|envie)\b/.test(norm);
  const detected = detectType(norm, text, ctx.categories);
  const baseType = detected.type;
  const type: TransactionType = transferVerb ? "transfer" : baseType;
  const typeUncertain = !transferVerb && detected.uncertain;
  const categoryMatch = matchKeyword(text, ctx.categories, baseType);
  const accountMatch = matchAccount(text, ctx.accounts);
  const toAccountMatch = matchAccount(
    norm.replace(normalizeText(accountMatch?.name || ""), " "),
    ctx.accounts,
  );

  const mainAmount = amounts.length > 0
    ? amounts.reduce((best, cur) => (cur.value > best.value ? cur : best))
    : null;

  const fallbackCategory =
    ctx.categories.find((c) => c.kind === baseType && (c.name === "Otros gastos" || c.name === "Otros ingresos")) ||
    ctx.categories.find((c) => c.kind === baseType) ||
    DEFAULT_CATEGORIES.find((c) => c.kind === baseType);

  const category = categoryMatch.category || fallbackCategory;
  const description = cleanDescription(
    text,
    [
      ...amounts.map((a) => a.raw),
      ...(dateFound ? [dateFound.raw] : []),
      ...ACTION_VERBS,
      ...(accountMatch ? [accountMatch.name, ...(ACCOUNT_ALIASES[accountMatch.name] || [])] : []),
      ...(toAccountMatch ? [toAccountMatch.name, ...(ACCOUNT_ALIASES[toAccountMatch.name] || [])] : []),
    ],
    category?.name || "Movimiento",
  );

  let confidence = 0.55;
  if (mainAmount) confidence += 0.2;
  if (categoryMatch.category) confidence += 0.12;
  if (accountMatch) confidence += 0.05;
  if (dateFound) confidence += 0.05;
  if (amounts.length > 1) confidence -= 0.15;
  if (!mainAmount) confidence -= 0.4;
  if (typeUncertain) confidence -= 0.15;
  confidence = Math.max(0, Math.min(1, confidence));

  const needsReview =
    !mainAmount ||
    amounts.length > 1 ||
    !categoryMatch.category ||
    typeUncertain ||
    (transferVerb && (!accountMatch || !toAccountMatch));

  return {
    type,
    amount: mainAmount?.value ?? 0,
    description,
    occurredOn: dateFound?.date ?? today,
    categoryName: category?.name,
    accountName: accountMatch?.name ?? ctx.accounts[0]?.name,
    confidence,
    engine: "rules",
    needsReview,
    typeUncertain,
  };
}
