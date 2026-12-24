import { createHmac, createHash, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import type { NextResponse } from "next/server";
import { env } from "./env";

export const SESSION_COOKIE = "finanzas_session";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 días

function sign(payload: string): string {
  return createHmac("sha256", env.appSecret()).update(payload).digest("hex");
}

export function createSessionToken(userId: number): string {
  const payload = Buffer.from(
    JSON.stringify({ uid: userId, exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS }),
  ).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

export function verifySessionToken(token: string | undefined): number | null {
  if (!token) return null;
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return null;
  const expected = Buffer.from(sign(payload), "hex");
  const received = Buffer.from(signature, "hex");
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      uid: number;
      exp: number;
    };
    if (!Number.isFinite(data.uid) || data.exp < Math.floor(Date.now() / 1000)) return null;
    return data.uid;
  } catch {
    return null;
  }
}

export function setSessionCookie(res: NextResponse, userId: number): void {
  res.cookies.set(SESSION_COOKIE, createSessionToken(userId), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
}

export async function getAuthenticatedUserId(): Promise<number | null> {
  const store = await cookies();
  return verifySessionToken(store.get(SESSION_COOKIE)?.value);
}

/** Valida los datos del widget "Iniciar sesión con Telegram" (HMAC-SHA256 oficial). */
export function verifyTelegramLogin(data: Record<string, string>): boolean {
  const { hash, ...rest } = data;
  if (!hash || !rest.auth_date) return false;
  const authDate = Number(rest.auth_date);
  if (!Number.isFinite(authDate) || Math.abs(Date.now() / 1000 - authDate) > 86400) return false;

  const checkString = Object.keys(rest)
    .sort()
    .map((key) => `${key}=${rest[key]}`)
    .join("\n");
  const secretKey = createHash("sha256").update(env.botToken()).digest();
  const expected = createHmac("sha256", secretKey).update(checkString).digest("hex");
  const a = Buffer.from(expected, "hex");
  const b = Buffer.from(hash, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Hash del código de un solo uso enviado por el bot (/login). */
export function hashLoginCode(code: string): string {
  return createHmac("sha256", env.appSecret()).update(`login-code:${code}`).digest("hex");
}
