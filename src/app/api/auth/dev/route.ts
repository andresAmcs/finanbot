import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { setSessionCookie } from "@/lib/auth";
import { env } from "@/lib/env";
import { clearAuthAttempts, clientKey, consumeAuthAttempt } from "@/lib/rate-limit";
import { ensureUser } from "@/lib/repo";
import { db } from "@/lib/supabase";

/** Acceso de respaldo por código (requiere DEV_LOGIN_CODE). */
export async function POST(request: Request) {
  const key = `dev:${clientKey(request)}`;
  if (!(await consumeAuthAttempt(key, 10))) {
    return NextResponse.json({ ok: false, error: "Demasiados intentos. Inténtalo en unos minutos." }, { status: 429 });
  }
  const code = env.devLoginCode();
  if (!code) return NextResponse.json({ ok: false, error: "Acceso por código desactivado" }, { status: 403 });
  const body = (await request.json().catch(() => ({}))) as { code?: string };
  const received = Buffer.from(String(body.code || ""));
  const expected = Buffer.from(code);
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) {
    return NextResponse.json({ ok: false, error: "Código incorrecto" }, { status: 401 });
  }

  // Si hay una sola cuenta web registrada, el respaldo entra en esa cuenta real
  // en vez del usuario de desarrollo inicial.
  const { data: accounts } = await db().from("web_accounts").select("user_id").limit(2);
  let userId: number;
  if (accounts?.length === 1) {
    userId = Number(accounts[0].user_id);
  } else {
    const { data: first } = await db().from("users").select("id").order("created_at").limit(1).maybeSingle();
    userId = first ? Number(first.id) : 100_000_001;
  }
  // No llamar a ensureUser sobre una cuenta existente: sobrescribiría su chat_id.
  const existing = await db().from("users").select("id").eq("id", userId).maybeSingle();
  if (!existing.data) await ensureUser(userId, userId, "dev_local", "Desarrollo");
  await clearAuthAttempts(key);
  const res = NextResponse.json({ ok: true, userId });
  setSessionCookie(res, userId);
  return res;
}
