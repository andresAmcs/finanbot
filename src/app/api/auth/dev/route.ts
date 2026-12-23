import { NextResponse } from "next/server";
import { createSessionToken, SESSION_COOKIE } from "@/lib/auth";
import { env } from "@/lib/env";
import { ensureUser } from "@/lib/repo";
import { db } from "@/lib/supabase";

/** Acceso temporal en desarrollo local (requiere DEV_LOGIN_CODE). */
export async function POST(request: Request) {
  const code = process.env.NODE_ENV === "production" ? "" : env.devLoginCode();
  if (!code) return NextResponse.json({ ok: false, error: "Modo dev desactivado" }, { status: 403 });
  const body = (await request.json().catch(() => ({}))) as { code?: string };
  if (body.code !== code) return NextResponse.json({ ok: false, error: "Código incorrecto" }, { status: 401 });

  const { data: first } = await db().from("users").select("id").order("created_at").limit(1).maybeSingle();
  const userId = first ? Number(first.id) : 100_000_001;
  await ensureUser(userId, userId, "dev_local", "Desarrollo");
  const res = NextResponse.json({ ok: true, userId });
  res.cookies.set(SESSION_COOKIE, createSessionToken(userId), {
    httpOnly: true,
    sameSite: "lax",
    secure: false,
    path: "/",
    maxAge: 60 * 60 * 24 * 7,
  });
  return res;
}
