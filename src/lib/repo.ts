import { db } from "./supabase";
import { DEFAULT_ACCOUNTS, DEFAULT_CATEGORIES, DEFAULT_SETTINGS, mergeSettings } from "./defaults";
import { monthEnd, monthStart, toNumber } from "./format";
import { sendMessage, type SendMessageOptions } from "./telegram";
import type {
  AccountRow,
  CategoryRow,
  RecurringRuleRow,
  TransactionRow,
  TransactionType,
  UserRow,
  UserSettings,
} from "./types";

export async function getUser(userId: number): Promise<UserRow | null> {
  const { data, error } = await db().from("users").select("*").eq("id", userId).maybeSingle();
  if (error) throw error;
  return data ? ({ ...data, settings: mergeSettings(data.settings) } as UserRow) : null;
}

/** Crea el usuario y siembra cuentas y categorías por defecto la primera vez. */
export async function ensureUser(
  userId: number,
  chatId: number,
  username?: string | null,
  firstName?: string,
): Promise<UserRow> {
  const existing = await getUser(userId);
  if (existing) {
    if (existing.chat_id !== chatId) {
      await db().from("users").update({ chat_id: chatId, updated_at: new Date().toISOString() }).eq("id", userId);
      existing.chat_id = chatId;
    }
    return existing;
  }

  const { data, error } = await db()
    .from("users")
    .insert({
      id: userId,
      chat_id: chatId,
      username: username ?? null,
      first_name: firstName || "Usuario",
      settings: DEFAULT_SETTINGS,
    })
    .select()
    .single();
  if (error) throw error;

  await db().from("accounts").insert(
    DEFAULT_ACCOUNTS.map((a) => ({ ...a, user_id: userId })),
  );
  await db().from("categories").insert(
    DEFAULT_CATEGORIES.map((c) => ({ ...c, user_id: userId })),
  );

  return { ...data, settings: mergeSettings(data.settings) } as UserRow;
}

/** Usuario efectivo para un ID de Telegram: si está vinculado a una cuenta web, usa esa cuenta. */
export async function ensureTelegramUser(
  telegramId: number,
  chatId: number,
  username?: string | null,
  firstName?: string,
): Promise<UserRow> {
  const { data: linked } = await db()
    .from("web_accounts")
    .select("user_id")
    .eq("telegram_user_id", telegramId)
    .maybeSingle();
  if (linked) {
    const webUser = await getUser(Number(linked.user_id));
    if (webUser) {
      if (webUser.chat_id !== chatId) {
        await db()
          .from("users")
          .update({ chat_id: chatId, updated_at: new Date().toISOString() })
          .eq("id", webUser.id);
        webUser.chat_id = chatId;
      }
      return webUser;
    }
  }
  return ensureUser(telegramId, chatId, username, firstName);
}

export async function updateUserSettings(
  userId: number,
  patch: Partial<UserSettings>,
): Promise<UserRow> {
  const current = await getUser(userId);
  if (!current) throw new Error("Usuario no encontrado");
  const settings = mergeSettings({ ...current.settings, ...patch });
  const { data, error } = await db()
    .from("users")
    .update({ settings, updated_at: new Date().toISOString() })
    .eq("id", userId)
    .select()
    .single();
  if (error) throw error;
  return { ...data, settings } as UserRow;
}

export async function getAccounts(userId: number): Promise<AccountRow[]> {
  const { data, error } = await db()
    .from("accounts")
    .select("*")
    .eq("user_id", userId)
    .eq("active", true)
    .order("sort_order");
  if (error) throw error;
  return (data || []) as AccountRow[];
}

export async function getCategories(userId: number): Promise<CategoryRow[]> {
  const { data, error } = await db()
    .from("categories")
    .select("*")
    .eq("user_id", userId)
    .order("sort_order");
  if (error) throw error;
  return (data || []) as CategoryRow[];
}

export async function getTransactions(userId: number, opts?: {
  from?: string;
  to?: string;
  limit?: number;
}): Promise<TransactionRow[]> {
  let query = db()
    .from("transactions")
    .select("*")
    .eq("user_id", userId)
    .order("occurred_on", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(opts?.limit ?? 1000);
  if (opts?.from) query = query.gte("occurred_on", opts.from);
  if (opts?.to) query = query.lte("occurred_on", opts.to);
  const { data, error } = await query;
  if (error) throw error;
  return (data || []) as TransactionRow[];
}

export async function getRecurringRules(userId: number, includeInactive = false): Promise<RecurringRuleRow[]> {
  let query = db()
    .from("recurring_rules")
    .select("*")
    .eq("user_id", userId)
    .order("next_due");
  if (!includeInactive) query = query.eq("active", true);
  const { data, error } = await query;
  if (error) throw error;
  return (data || []) as RecurringRuleRow[];
}

export interface CreateTransactionInput {
  accountId: string;
  toAccountId?: string | null;
  categoryId?: string | null;
  type: TransactionType;
  amount: number;
  description: string;
  occurredOn: string;
  source?: TransactionRow["source"];
  recurringId?: string | null;
  rawMessage?: string | null;
}

export async function createTransaction(
  userId: number,
  input: CreateTransactionInput,
): Promise<TransactionRow> {
  if (input.type === "transfer" && (!input.toAccountId || input.toAccountId === input.accountId)) {
    throw new Error("Una transferencia requiere una cuenta destino distinta.");
  }
  const { data, error } = await db()
    .from("transactions")
    .insert({
      user_id: userId,
      account_id: input.accountId,
      to_account_id: input.toAccountId ?? null,
      category_id: input.categoryId ?? null,
      type: input.type,
      amount: input.amount,
      description: input.description,
      occurred_on: input.occurredOn,
      source: input.source ?? "telegram",
      recurring_id: input.recurringId ?? null,
      raw_message: input.rawMessage ?? null,
    })
    .select()
    .single();
  if (error) throw error;
  await db().rpc("recompute_balances", { p_user_id: userId });
  return data as TransactionRow;
}

export async function deleteTransaction(userId: number, txId: string): Promise<void> {
  const { error } = await db()
    .from("transactions")
    .delete()
    .eq("id", txId)
    .eq("user_id", userId);
  if (error) throw error;
  await db().rpc("recompute_balances", { p_user_id: userId });
}

export type TransactionUpdatePatch = Partial<
  Pick<
    TransactionRow,
    "description" | "amount" | "occurred_on" | "account_id" | "to_account_id" | "category_id" | "type"
  >
>;

export async function updateTransaction(
  userId: number,
  txId: string,
  patch: TransactionUpdatePatch,
): Promise<TransactionRow> {
  const { data: current, error: currentError } = await db()
    .from("transactions")
    .select("*")
    .eq("id", txId)
    .eq("user_id", userId)
    .maybeSingle();
  if (currentError) throw currentError;
  if (!current) throw new Error("Movimiento no encontrado");

  const row = current as TransactionRow;
  const nextType = patch.type ?? row.type;
  const nextAccountId = patch.account_id ?? row.account_id;
  const nextToAccountId = patch.to_account_id !== undefined ? patch.to_account_id : row.to_account_id;

  if (nextType === "transfer" && (!nextToAccountId || nextToAccountId === nextAccountId)) {
    throw new Error("Una transferencia requiere una cuenta destino distinta.");
  }

  const finalPatch: TransactionUpdatePatch = { ...patch };
  if (nextType === "transfer") {
    finalPatch.category_id = null;
  } else {
    finalPatch.to_account_id = null;
  }

  const { data, error } = await db()
    .from("transactions")
    .update(finalPatch)
    .eq("id", txId)
    .eq("user_id", userId)
    .select()
    .single();
  if (error) throw error;
  await db().rpc("recompute_balances", { p_user_id: userId });
  return data as TransactionRow;
}

export interface MonthlySnapshot {
  income: number;
  expense: number;
  net: number;
  byCategory: Array<{ name: string; amount: number; color: string; budget: number }>;
  daily: Array<{ date: string; income: number; expense: number }>;
  transactionCount: number;
}

export async function getMonthlySnapshot(
  userId: number,
  monthDate: string,
  categories?: CategoryRow[],
  transactions?: TransactionRow[],
): Promise<MonthlySnapshot> {
  const cats = categories ?? (await getCategories(userId));
  const txs = transactions ?? (await getTransactions(userId, {
    from: monthStart(monthDate),
    to: monthEnd(monthDate),
  }));

  let income = 0;
  let expense = 0;
  const catMap = new Map<string, number>();
  const dailyMap = new Map<string, { income: number; expense: number }>();

  for (const t of txs) {
    const amount = toNumber(t.amount);
    if (t.type === "income") income += amount;
    if (t.type === "expense") {
      expense += amount;
      const key = t.category_id || "sin-categoria";
      catMap.set(key, (catMap.get(key) || 0) + amount);
    }
    const day = dailyMap.get(t.occurred_on) || { income: 0, expense: 0 };
    if (t.type === "income") day.income += amount;
    if (t.type === "expense") day.expense += amount;
    dailyMap.set(t.occurred_on, day);
  }

  const byCategory = Array.from(catMap.entries())
    .map(([id, amount]) => {
      const cat = cats.find((c) => c.id === id);
      return {
        name: cat?.name || "Sin categoría",
        amount,
        color: cat?.color || "#94a3b8",
        budget: cat ? toNumber(cat.budget_monthly) : 0,
      };
    })
    .sort((a, b) => b.amount - a.amount);

  const daily = Array.from(dailyMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, v]) => ({ date, ...v }));

  return { income, expense, net: income - expense, byCategory, daily, transactionCount: txs.length };
}

/** Envía una notificación una sola vez por dedupeKey (idempotente ante re-ejecuciones del cron). */
export async function sendOnce(
  userId: number,
  kind: string,
  dedupeKey: string,
  chatId: number,
  text: string,
  options: SendMessageOptions = {},
): Promise<boolean> {
  const { error: insertError } = await db()
    .from("notifications_log")
    .insert({ user_id: userId, kind, dedupe_key: dedupeKey, payload: { text } });
  if (insertError) {
    // 23505 = unique_violation -> ya enviada
    if (insertError.code === "23505") return false;
    throw insertError;
  }
  try {
    await sendMessage(chatId, text, options);
    return true;
  } catch (err) {
    await db().from("notifications_log").delete().eq("dedupe_key", dedupeKey);
    throw err;
  }
}
