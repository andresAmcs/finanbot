import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { DEFAULT_ACCOUNTS, DEFAULT_CATEGORIES, DEFAULT_SETTINGS } from "./defaults";
import { db } from "./supabase";

const scrypt = promisify(scryptCallback);

export interface WebAccountRow {
  user_id: number;
  email: string;
  password_hash: string;
  telegram_user_id: number | null;
  created_at: string;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const derived = (await scrypt(password, salt, 64)) as Buffer;
  return `scrypt:${salt}:${derived.toString("hex")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split(":");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, hex] = parts;
  const expected = Buffer.from(hex, "hex");
  if (!expected.length) return false;
  const actual = (await scrypt(password, salt, expected.length)) as Buffer;
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export async function findWebAccountByEmail(email: string): Promise<WebAccountRow | null> {
  const { data, error } = await db()
    .from("web_accounts")
    .select("*")
    .eq("email", normalizeEmail(email))
    .maybeSingle();
  if (error) throw error;
  return data ? { ...data, user_id: Number(data.user_id), telegram_user_id: data.telegram_user_id === null ? null : Number(data.telegram_user_id) } : null;
}

export async function findWebAccountByUserId(userId: number): Promise<WebAccountRow | null> {
  const { data, error } = await db()
    .from("web_accounts")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  return data ? { ...data, user_id: Number(data.user_id), telegram_user_id: data.telegram_user_id === null ? null : Number(data.telegram_user_id) } : null;
}

export async function findWebAccountByTelegramId(tgUserId: number): Promise<WebAccountRow | null> {
  const { data, error } = await db()
    .from("web_accounts")
    .select("*")
    .eq("telegram_user_id", tgUserId)
    .maybeSingle();
  if (error) throw error;
  return data ? { ...data, user_id: Number(data.user_id), telegram_user_id: data.telegram_user_id === null ? null : Number(data.telegram_user_id) } : null;
}

/** Crea una cuenta web con sus 5 cuentas y categorías iniciales. */
export async function createWebAccount(
  email: string,
  password: string,
  name?: string,
): Promise<{ userId: number; email: string }> {
  const normalized = normalizeEmail(email);
  if (await findWebAccountByEmail(normalized)) {
    throw new Error("Ya existe una cuenta registrada con ese correo");
  }

  const { data: idData, error: idError } = await db().rpc("next_web_user_id");
  if (idError) throw idError;
  const userId = Number(idData);

  // chat_id negativo: la cuenta aún no tiene Telegram vinculado (no recibe avisos).
  const { error: userError } = await db().from("users").insert({
    id: userId,
    chat_id: -userId,
    username: normalized.split("@")[0],
    first_name: name?.trim() || normalized.split("@")[0],
    settings: DEFAULT_SETTINGS,
  });
  if (userError) throw userError;

  const { error: accountsError } = await db()
    .from("accounts")
    .insert(DEFAULT_ACCOUNTS.map((a) => ({ ...a, user_id: userId })));
  if (accountsError) throw accountsError;

  const { error: categoriesError } = await db()
    .from("categories")
    .insert(DEFAULT_CATEGORIES.map((c) => ({ ...c, user_id: userId })));
  if (categoriesError) throw categoriesError;

  const passwordHash = await hashPassword(password);
  const { error: accError } = await db().from("web_accounts").insert({
    user_id: userId,
    email: normalized,
    password_hash: passwordHash,
  });
  if (accError) throw accError;

  return { userId, email: normalized };
}
