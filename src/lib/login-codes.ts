import { randomInt } from "node:crypto";
import { hashLoginCode } from "./auth";
import { db } from "./supabase";

const CODE_TTL_MS = 10 * 60 * 1000; // 10 minutos

function generateCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

/** Crea un código de 6 dígitos para entrar a la web; invalida los anteriores del usuario. */
export async function issueLoginCode(userId: number, chatId: number): Promise<string> {
  const code = generateCode();
  const { error: delError } = await db()
    .from("login_codes")
    .delete()
    .eq("user_id", userId)
    .eq("purpose", "login")
    .is("consumed_at", null);
  if (delError) throw delError;

  const { error } = await db().from("login_codes").insert({
    user_id: userId,
    chat_id: chatId,
    code_hash: hashLoginCode(code),
    purpose: "login",
    expires_at: new Date(Date.now() + CODE_TTL_MS).toISOString(),
  });
  if (error) throw error;
  return code;
}

/** Valida y consume un código de login. Devuelve null si no existe, expiró o ya se usó. */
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
    .eq("purpose", "login")
    .is("consumed_at", null)
    .gt("expires_at", now)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;

  // Consumo atómico para que no pueda usarse dos veces en paralelo.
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

/** Crea un código que el usuario enviará al bot con /vincular CODE desde su cuenta web. */
export async function issueLinkCode(targetUserId: number): Promise<string> {
  const code = generateCode();
  const { error: delError } = await db()
    .from("login_codes")
    .delete()
    .eq("target_user_id", targetUserId)
    .eq("purpose", "link")
    .is("consumed_at", null);
  if (delError) throw delError;

  const { error } = await db().from("login_codes").insert({
    user_id: targetUserId,
    chat_id: -targetUserId,
    target_user_id: targetUserId,
    code_hash: hashLoginCode(code),
    purpose: "link",
    expires_at: new Date(Date.now() + CODE_TTL_MS).toISOString(),
  });
  if (error) throw error;
  return code;
}

/** Valida y consume un código de vinculación. Devuelve el user_id de la cuenta web destino. */
export async function consumeLinkCode(rawCode: string): Promise<number | null> {
  const code = rawCode.replace(/\D/g, "");
  if (!/^\d{6}$/.test(code)) return null;
  const now = new Date().toISOString();
  const { data, error } = await db()
    .from("login_codes")
    .select("id, target_user_id")
    .eq("code_hash", hashLoginCode(code))
    .eq("purpose", "link")
    .is("consumed_at", null)
    .gt("expires_at", now)
    .maybeSingle();
  if (error) throw error;
  if (!data?.target_user_id) return null;

  const { data: claimed, error: claimError } = await db()
    .from("login_codes")
    .update({ consumed_at: now })
    .eq("id", data.id)
    .is("consumed_at", null)
    .select("id")
    .maybeSingle();
  if (claimError) throw claimError;
  if (!claimed) return null;

  return Number(data.target_user_id);
}
