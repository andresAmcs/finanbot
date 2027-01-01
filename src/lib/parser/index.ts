import { env } from "../env";
import type { AccountRow, CategoryRow, ParsedTransaction, TransactionType } from "../types";
import { parseWithLLM } from "./llm";
import { matchAccount, matchKeyword, normalizeText, parseWithRules, type RuleContext } from "./rules";

export interface ParseContext extends RuleContext {
  llmEnabled?: boolean;
}

export interface ResolvedParse extends ParsedTransaction {
  categoryId: string;
  accountId: string;
  toAccountId: string | null;
}

function resolveCategory(
  name: string | undefined,
  categories: CategoryRow[],
  type: TransactionType,
): CategoryRow | undefined {
  if (!name) return undefined;
  const target = normalizeText(name);
  return (
    categories.find((c) => normalizeText(c.name) === target && c.kind === (type === "income" ? "income" : "expense")) ||
    categories.find((c) => normalizeText(c.name) === target)
  );
}

function resolveAccount(name: string | undefined, accounts: AccountRow[]): AccountRow | undefined {
  if (!name) return undefined;
  const target = normalizeText(name);
  return matchAccount(name, accounts) ?? accounts.find((a) => normalizeText(a.name) === target);
}

/** Combina reglas locales + IA opcional y resuelve IDs reales de categoría y cuenta. */
export async function parseNaturalLanguage(
  text: string,
  ctx: ParseContext,
): Promise<ResolvedParse> {
  const base = parseWithRules(text, ctx);
  let result: ParsedTransaction = base;

  // Si el tipo (gasto/ingreso) es incierto no dejamos que la IA lo adivine:
  // se pregunta al usuario con botones antes de registrar.
  if (base.needsReview && !base.typeUncertain && ctx.llmEnabled && env.geminiApiKey()) {
    const ai = await parseWithLLM(text, ctx);
    if (ai && ai.amount > 0) {
      const aiCategory = resolveCategory(ai.category ?? undefined, ctx.categories, ai.type);
      const aiAccount = resolveAccount(ai.account ?? undefined, ctx.accounts);
      const aiToAccount = resolveAccount(ai.to_account ?? undefined, ctx.accounts);
      result = {
        type: ai.type,
        amount: ai.amount,
        description: ai.description || base.description,
        occurredOn: ai.occurred_on,
        categoryName: aiCategory?.name ?? ai.category ?? base.categoryName,
        accountName: aiAccount?.name ?? base.accountName,
        confidence: 0.9,
        engine: "hybrid",
        needsReview: !aiCategory || !aiAccount,
      };
      // Para transferencias guardamos la cuenta destino en el campo auxiliar
      if (ai.type === "transfer" && aiToAccount) {
        (result as ParsedTransaction & { toAccountName?: string }).toAccountName = aiToAccount.name;
      }
    }
  }

  const type = result.type;
  const category =
    resolveCategory(result.categoryName, ctx.categories, type) ??
    matchKeyword(result.description, ctx.categories, type === "income" ? "income" : "expense").category ??
    ctx.categories.find((c) => c.kind === (type === "income" ? "income" : "expense") && c.name.startsWith("Otros"));

  const account = resolveAccount(result.accountName, ctx.accounts) ?? ctx.accounts[0];
  const toAccountName = (result as ParsedTransaction & { toAccountName?: string }).toAccountName;
  const toAccount = type === "transfer" ? resolveAccount(toAccountName, ctx.accounts) ?? null : null;

  if (!account) throw new Error("No hay cuentas configuradas. Usa /cuentas o la app web para crear una.");

  return {
    ...result,
    typeUncertain: base.typeUncertain ?? false,
    categoryId: category?.id ?? "",
    accountId: account.id,
    toAccountId: toAccount?.id ?? null,
  };
}
