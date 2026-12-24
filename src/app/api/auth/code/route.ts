import { NextResponse } from "next/server";
import { createSessionToken, SESSION_COOKIE } from "@/lib/auth";
import { consumeLoginCode } from "@/lib/login-codes";
import { ensureUser } from "@/lib/repo";
import { db } from "@/lib/supabase";

// Pequeño límite en memoria contra fuerza bruta de códigos de 6 dígitos.
const attempts = new Map<string, { count: number; resetAt: number }>();
const MAX_ATTEMPTS = 10;
const WINDOW_MS = 15 * 60 * 1000;

function clientKey(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  return forwarded?.split(",")[0]?.trim() || "local";
}

export async function POST(request: Request) {
  const key = clientKey(request);
  const now = Date.now();
  const state = attempts.get(key);
  if (state && state.resetAt > now && state.count >= MAX_ATTEMPTS) {
    return NextResponse.json(
      { ok: false, error: "Demasiados intentos. Pide un código nuevo con /login e inténtalo en unos minutos." },
      { status: 429 },
    );
  }

  let body: { code?: string };
  try {
    body = (await request.json()) as { code?: string };
  } catch {
    return NextResponse.json({ ok: false, error: "Solicitud inválida" }, { status: 400 });
  }

  let claimed: { userId: number; chatId: number } | null;
  try {
    claimed = await consumeLoginCode(String(body.code || ""));
  } catch (err) {
    console.error("[auth/code]", err);
    return NextResponse.json({ ok: false, error: "No se pudo validar el código" }, { status: 500 });
  }

  if (!claimed) {
    attempts.set(key, {
      count: (state && state.resetAt > now ? state.count : 0) + 1,
      resetAt: state && state.resetAt > now ? state.resetAt : now + WINDOW_MS,
    });
    return NextResponse.json(
      { ok: false, error: "Código incorrecto, expirado o ya usado. Envía /login al bot para obtener uno nuevo." },
      { status: 401 },
    );
  }

  attempts.delete(key);
  const user = await ensureUser(claimed.userId, claimed.chatId);

  // Limpieza best-effort de códigos antiguos.
  void (async () => {
    try {
      await db()
        .from("login_codes")
        .delete()
        .lt("created_at", new Date(now - 24 * 60 * 60 * 1000).toISOString());
    } catch {
      // No bloquea el login si la limpieza falla.
    }
  })();

  const res = NextResponse.json({ ok: true, userId: user.id });
  res.cookies.set(SESSION_COOKIE, createSessionToken(user.id), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
  return res;
}
