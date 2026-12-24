import { DEFAULT_SETTINGS } from "./defaults";
import { db } from "./supabase";
import type { AccountRow, CategoryRow, RecurringRuleRow, TransactionRow } from "./types";

function dbError<T>(label: string, result: { data: T | null; error: { message: string } | null }): T {
  if (result.error) throw new Error(`${label}: ${result.error.message}`);
  return result.data as T;
}

async function recomputeBalancesInApp(userId: number): Promise<void> {
  const tx = dbError(
    "leer movimientos para recalcular saldos",
    await db().from("transactions").select("*").eq("user_id", userId),
  ) as TransactionRow[];
  const accounts = dbError(
    "leer cuentas para recalcular saldos",
    await db().from("accounts").select("*").eq("user_id", userId),
  ) as AccountRow[];

  const balances = new Map<string, number>();
  for (const acc of accounts) balances.set(acc.id, 0);
  for (const t of tx) {
    const amount = Number(t.amount);
    if (t.type === "income") {
      balances.set(t.account_id, (balances.get(t.account_id) || 0) + amount);
    } else if (t.type === "expense") {
      balances.set(t.account_id, (balances.get(t.account_id) || 0) - amount);
    } else if (t.type === "transfer") {
      balances.set(t.account_id, (balances.get(t.account_id) || 0) - amount);
      if (t.to_account_id) {
        balances.set(t.to_account_id, (balances.get(t.to_account_id) || 0) + amount);
      }
    }
  }
  for (const [id, balance] of balances) {
    dbError(
      "actualizar saldo",
      await db().from("accounts").update({ balance }).eq("id", id).select("id"),
    );
  }
}

/** Vincula un chat de Telegram a una cuenta web, fusionando sus cuentas, categorías y movimientos. */
export async function linkTelegramAccount(
  webUserId: number,
  tgUserId: number,
  chatId: number,
  telegramUsername?: string | null,
): Promise<void> {
  if (webUserId === tgUserId) throw new Error("No puedes vincular la misma cuenta");

  const webAcc = dbError(
    "leer cuenta web",
    await db().from("web_accounts").select("*").eq("user_id", webUserId).maybeSingle(),
  ) as { telegram_user_id: number | null } | null;
  if (!webAcc) throw new Error("Cuenta web no encontrada");
  if (webAcc.telegram_user_id === tgUserId) {
    dbError("actualizar chat", await db().from("users").update({ chat_id: chatId }).eq("id", webUserId));
    return;
  }
  if (webAcc.telegram_user_id !== null) throw new Error("Esta cuenta web ya tiene un Telegram vinculado");

  const owner = dbError(
    "comprobar vinculación previa",
    await db().from("web_accounts").select("user_id").eq("telegram_user_id", tgUserId).maybeSingle(),
  );
  if (owner) throw new Error("Ese Telegram ya está vinculado a otra cuenta web");

  const [webAccountsRes, tgAccountsRes, webCatsRes, tgCatsRes, tgTxRes, tgRulesRes] = await Promise.all([
    db().from("accounts").select("*").eq("user_id", webUserId),
    db().from("accounts").select("*").eq("user_id", tgUserId),
    db().from("categories").select("*").eq("user_id", webUserId),
    db().from("categories").select("*").eq("user_id", tgUserId),
    db().from("transactions").select("*").eq("user_id", tgUserId),
    db().from("recurring_rules").select("*").eq("user_id", tgUserId),
  ]);
  dbError("leer cuentas", webAccountsRes);
  dbError("leer cuentas de Telegram", tgAccountsRes);
  dbError("leer categorías", webCatsRes);
  dbError("leer categorías de Telegram", tgCatsRes);
  dbError("leer movimientos de Telegram", tgTxRes);
  dbError("leer recurrentes de Telegram", tgRulesRes);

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
      dbError(
        `mover cuenta ${acc.name}`,
        await db().from("accounts").update({ user_id: webUserId }).eq("id", acc.id).select("id"),
      );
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
      dbError(
        `mover categoría ${cat.name}`,
        await db().from("categories").update({ user_id: webUserId }).eq("id", cat.id).select("id"),
      );
      categoryMap.set(cat.id, cat.id);
    }
  }

  const mappedAccount = (id: string) => accountMap.get(id) || id;
  const mappedCategory = (id: string | null) => (id ? categoryMap.get(id) || id : null);

  for (const tx of tgTx) {
    dbError(
      `mover movimiento ${tx.description}`,
      await db()
        .from("transactions")
        .update({
          user_id: webUserId,
          account_id: mappedAccount(tx.account_id),
          to_account_id: tx.to_account_id ? mappedAccount(tx.to_account_id) : null,
          category_id: mappedCategory(tx.category_id),
        })
        .eq("id", tx.id)
        .select("id"),
    );
  }

  for (const rule of tgRules) {
    dbError(
      `mover regla recurrente ${rule.name}`,
      await db()
        .from("recurring_rules")
        .update({
          user_id: webUserId,
          account_id: mappedAccount(rule.account_id),
          category_id: mappedCategory(rule.category_id),
        })
        .eq("id", rule.id)
        .select("id"),
    );
  }

  dbError(
    "actualizar chat de la cuenta web",
    await db()
      .from("users")
      .update({ chat_id: chatId, updated_at: new Date().toISOString() })
      .eq("id", webUserId)
      .select("id"),
  );

  // Recalcula saldos con los movimientos combinados (sin depender de la función RPC).
  await recomputeBalancesInApp(webUserId);

  // Borra los restos del usuario de Telegram en orden seguro (evita FK on delete restrict).
  dbError("limpiar avisos de Telegram", await db().from("notifications_log").delete().eq("user_id", tgUserId));
  dbError("limpiar códigos de Telegram", await db().from("login_codes").delete().eq("user_id", tgUserId));
  dbError("borrar movimientos sobrantes", await db().from("transactions").delete().eq("user_id", tgUserId));
  dbError("borrar recurrentes sobrantes", await db().from("recurring_rules").delete().eq("user_id", tgUserId));
  dbError("borrar cuentas de Telegram", await db().from("accounts").delete().eq("user_id", tgUserId));
  dbError("borrar categorías de Telegram", await db().from("categories").delete().eq("user_id", tgUserId));

  // Conservamos una fila inactiva del usuario de Telegram: web_accounts.telegram_user_id
  // tiene una FK a users(id), así que borrarla haría fallar la vinculación.
  // Con chat_id negativo no recibe notificaciones duplicadas (runJobs lo omite).
  const tgRow = dbError(
    "comprobar usuario temporal de Telegram",
    await db().from("users").select("id").eq("id", tgUserId).maybeSingle(),
  );
  if (tgRow) {
    dbError(
      "desactivar usuario temporal de Telegram",
      await db()
        .from("users")
        .update({ chat_id: -tgUserId, updated_at: new Date().toISOString() })
        .eq("id", tgUserId)
        .select("id"),
    );
  } else {
    dbError(
      "recrear referencia de Telegram",
      await db().from("users").insert({
        id: tgUserId,
        chat_id: -tgUserId,
        username: telegramUsername || null,
        first_name: "Telegram",
        settings: DEFAULT_SETTINGS,
      }),
    );
  }

  dbError(
    "guardar vinculación",
    await db()
      .from("web_accounts")
      .update({
        telegram_user_id: tgUserId,
        telegram_username: telegramUsername || null,
        updated_at: new Date().toISOString(),
      })
      .eq("user_id", webUserId)
      .select("user_id"),
  );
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
