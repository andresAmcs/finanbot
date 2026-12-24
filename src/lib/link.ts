import { db } from "./supabase";
import type { AccountRow, CategoryRow, RecurringRuleRow, TransactionRow } from "./types";

/** Vincula un chat de Telegram a una cuenta web, fusionando sus cuentas, categorías y movimientos. */
export async function linkTelegramAccount(
  webUserId: number,
  tgUserId: number,
  chatId: number,
  telegramUsername?: string | null,
): Promise<void> {
  if (webUserId === tgUserId) throw new Error("No puedes vincular la misma cuenta");

  const { data: webAcc, error: accError } = await db()
    .from("web_accounts")
    .select("*")
    .eq("user_id", webUserId)
    .maybeSingle();
  if (accError) throw accError;
  if (!webAcc) throw new Error("Cuenta web no encontrada");
  if (webAcc.telegram_user_id === tgUserId) {
    await db().from("users").update({ chat_id: chatId }).eq("id", webUserId);
    return;
  }
  if (webAcc.telegram_user_id !== null) throw new Error("Esta cuenta web ya tiene un Telegram vinculado");

  const { data: owner } = await db()
    .from("web_accounts")
    .select("user_id")
    .eq("telegram_user_id", tgUserId)
    .maybeSingle();
  if (owner) throw new Error("Ese Telegram ya está vinculado a otra cuenta web");

  const [webAccountsRes, tgAccountsRes, webCatsRes, tgCatsRes, tgTxRes, tgRulesRes] = await Promise.all([
    db().from("accounts").select("*").eq("user_id", webUserId),
    db().from("accounts").select("*").eq("user_id", tgUserId),
    db().from("categories").select("*").eq("user_id", webUserId),
    db().from("categories").select("*").eq("user_id", tgUserId),
    db().from("transactions").select("*").eq("user_id", tgUserId),
    db().from("recurring_rules").select("*").eq("user_id", tgUserId),
  ]);
  for (const r of [webAccountsRes, tgAccountsRes, webCatsRes, tgCatsRes, tgTxRes, tgRulesRes]) {
    if (r.error) throw r.error;
  }

  const webAccounts = (webAccountsRes.data || []) as AccountRow[];
  const tgAccounts = (tgAccountsRes.data || []) as AccountRow[];
  const webCats = (webCatsRes.data || []) as CategoryRow[];
  const tgCats = (tgCatsRes.data || []) as CategoryRow[];
  const tgTx = (tgTxRes.data || []) as TransactionRow[];
  const tgRules = (tgRulesRes.data || []) as RecurringRuleRow[];

  // Cuentas: si el nombre ya existe en la web, reutilizamos la cuenta web y fusionamos saldos.
  const accountMap = new Map<string, string>();
  for (const acc of tgAccounts) {
    const existing = webAccounts.find((w) => w.name === acc.name);
    if (existing) {
      accountMap.set(acc.id, existing.id);
    } else {
      const { error } = await db().from("accounts").update({ user_id: webUserId }).eq("id", acc.id);
      if (error) throw error;
      accountMap.set(acc.id, acc.id);
    }
  }

  // Categorías: mismos nombre y tipo se fusionan.
  const categoryMap = new Map<string, string>();
  for (const cat of tgCats) {
    const existing = webCats.find((w) => w.name === cat.name && w.kind === cat.kind);
    if (existing) {
      categoryMap.set(cat.id, existing.id);
    } else {
      const { error } = await db().from("categories").update({ user_id: webUserId }).eq("id", cat.id);
      if (error) throw error;
      categoryMap.set(cat.id, cat.id);
    }
  }

  const mappedAccount = (id: string) => accountMap.get(id) || id;
  const mappedCategory = (id: string | null) => (id ? categoryMap.get(id) || id : null);

  for (const tx of tgTx) {
    const { error } = await db()
      .from("transactions")
      .update({
        user_id: webUserId,
        account_id: mappedAccount(tx.account_id),
        to_account_id: tx.to_account_id ? mappedAccount(tx.to_account_id) : null,
        category_id: mappedCategory(tx.category_id),
      })
      .eq("id", tx.id);
    if (error) throw error;
  }

  for (const rule of tgRules) {
    const { error } = await db()
      .from("recurring_rules")
      .update({
        user_id: webUserId,
        account_id: mappedAccount(rule.account_id),
        category_id: mappedCategory(rule.category_id),
      })
      .eq("id", rule.id);
    if (error) throw error;
  }

  const { error: userUpdateError } = await db()
    .from("users")
    .update({ chat_id: chatId, updated_at: new Date().toISOString() })
    .eq("id", webUserId);
  if (userUpdateError) throw userUpdateError;

  // Recalcula saldos con los movimientos combinados antes de borrar el usuario de Telegram.
  const { error: recomputeError } = await db().rpc("recompute_balances", { p_user_id: webUserId });
  if (recomputeError) throw recomputeError;

  const { error: deleteError } = await db().from("users").delete().eq("id", tgUserId);
  if (deleteError) throw deleteError;

  const { error: linkError } = await db()
    .from("web_accounts")
    .update({
      telegram_user_id: tgUserId,
      telegram_username: telegramUsername || null,
      updated_at: new Date().toISOString(),
    })
    .eq("user_id", webUserId);
  if (linkError) throw linkError;
}

/** Devuelve el usuario efectivo de un ID de Telegram (cuenta vinculada o usuario de Telegram). */
export async function resolveTelegramUser(tgUserId: number): Promise<number | null> {
  const { data } = await db()
    .from("web_accounts")
    .select("user_id")
    .eq("telegram_user_id", tgUserId)
    .maybeSingle();
  return data ? Number(data.user_id) : null;
}

export async function getLinkedAccount(userId: number): Promise<{
  linked: boolean;
  telegramUserId: number | null;
  username: string | null;
}> {
  const { data, error } = await db()
    .from("web_accounts")
    .select("telegram_user_id, telegram_username")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  const tgId = data?.telegram_user_id == null ? null : Number(data.telegram_user_id);
  return {
    linked: tgId !== null,
    telegramUserId: tgId,
    username: data?.telegram_username || null,
  };
}
