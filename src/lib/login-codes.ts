import { randomInt } from "node:crypto";
import { hashLoginCode } from "./auth";
import { db } from "./supabase";

const CODE_TTL_MS = 10 * 60 * 1000; // 10 minutos

/** Crea un código de 6 dígitos válido solo para este usuario; invalida los anteriores. */
export async function issueLoginCode(userId: number, chatId: number): Promise<string> {
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const now = new Date();
  const { error: delError } = await db()
    .from("login_codes")
    .delete()
    .eq("user_id", userId)
    .is("consumed_at", null);
  if (delError) throw delError;

  const { error } = await db().from("login_codes").insert({
    user_id: userId,
    chat_id: chatId,
    code_hash: hashLoginCode(code),
    expires_at: new Date(now.getTime() + CODE_TTL_MS).toISOString(),
  });
  if (error) throw error;
  return code;
}

/** Valida y consume el código de un solo uso. Devuelve null si no existe, expiró o ya se usó. */
export async function consumeLoginCode(
  rawCode: string,
): Promise<{ userId: number; chatId: number } | null> {
  const code = rawCode.replace(/\D/g, "");
  if (!/^\d{6}$/.test(code)) return null;
  const now = new Date().toISOString();
  const { data, error } = await db()
    .from("login_codes")
    .select("id, user_id, chat_id")
    .eq("code_hash", hashLoginCode(code))
    .is("consumed_at", null)
    .gt("expires_at", now)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;

  // Marca de forma atómica para que no pueda usarse dos veces en paralelo.
  const { data: claimed, error: claimError } = await db()
    .from("login_codes")
    .update({ consumed_at: now })
    .eq("id", data.id)
    .is("consumed_at", null)
    .select("id")
    .maybeSingle();
  if (claimError) throw claimError;
  if (!claimed) return null;

  return { userId: Number(data.user_id), chatId: Number(data.chat_id) };
}
