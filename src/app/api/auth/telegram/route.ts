import { NextResponse } from "next/server";
import { createSessionToken, SESSION_COOKIE, verifyTelegramLogin } from "@/lib/auth";
import { ensureUser } from "@/lib/repo";

export async function POST(request: Request) {
  let data: Record<string, string>;
  try {
    data = (await request.json()) as Record<string, string>;
  } catch {
    return NextResponse.json({ ok: false, error: "Datos inválidos" }, { status: 400 });
  }
  if (!verifyTelegramLogin(data)) {
    return NextResponse.json({ ok: false, error: "Firma de Telegram inválida o expirada" }, { status: 401 });
  }
  const id = Number(data.id);
  const user = await ensureUser(id, id, data.username || null, data.first_name || "Usuario");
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
