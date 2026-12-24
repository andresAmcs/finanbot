import { hashLoginCode } from "./auth";
import { db } from "./supabase";

export type LinkResult = "ok" | "invalid_code" | "same_account";

/**
 * Valida y consume el código de vinculación y fusiona todo en una sola transacción
 * de Postgres (migración 004_link_atomic.sql): bloqueo de filas, sin estados parciales
 * y sin gastar el código si la vinculación falla.
 */
export async function linkTelegramAccount(
  rawCode: string,
  tgUserId: number,
  chatId: number,
  telegramUsername?: string | null,
): Promise<LinkResult> {
  const code = rawCode.replace(/\D/g, "");
  if (!/^\d{6}$/.test(code)) return "invalid_code";

  const { data, error } = await db().rpc("link_telegram_account", {
    p_code_hash: hashLoginCode(code),
    p_tg_user_id: tgUserId,
    p_chat_id: chatId,
    p_telegram_username: telegramUsername || null,
  });
  if (error) {
    if (error.code === "42883" || error.code === "PGRST202") {
      throw new Error("Falta ejecutar la migración 004_link_atomic.sql en Supabase SQL Editor");
    }
    throw new Error(error.message);
  }
  return (data as LinkResult) || "ok";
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
