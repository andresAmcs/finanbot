import { NextResponse } from "next/server";
import { setSessionCookie } from "@/lib/auth";
import { consumeLoginCode } from "@/lib/login-codes";
import { clearAuthAttempts, clientKey, consumeAuthAttempt } from "@/lib/rate-limit";
import { ensureUser } from "@/lib/repo";
import { db } from "@/lib/supabase";

// Límite persistente contra fuerza bruta de códigos de 6 dígitos.
const LIMIT_KEY_PREFIX = "code:";
const MAX_ATTEMPTS = 10;
const WINDOW_SECONDS = 15 * 60;

export async function POST(request: Request) {
  const key = `${LIMIT_KEY_PREFIX}${clientKey(request)}`;
  if (!(await consumeAuthAttempt(key, MAX_ATTEMPTS, WINDOW_SECONDS))) {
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
    return NextResponse.json(
      { ok: false, error: "Código incorrecto, expirado o ya usado. Envía /login al bot para obtener uno nuevo." },
      { status: 401 },
    );
  }

  await clearAuthAttempts(key);
  const user = await ensureUser(claimed.userId, claimed.chatId);

  // Limpieza best-effort de códigos antiguos.
  void (async () => {
    try {
      await db()
        .from("login_codes")
        .delete()
        .lt("created_at", new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString());
    } catch {
      // No bloquea el login si la limpieza falla.
    }
  })();

  const res = NextResponse.json({ ok: true, userId: user.id });
  setSessionCookie(res, user.id);
  return res;
}
