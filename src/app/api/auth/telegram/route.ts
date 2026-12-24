import { NextResponse } from "next/server";
import { setSessionCookie, verifyTelegramLogin } from "@/lib/auth";
import { ensureTelegramUser } from "@/lib/repo";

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
  const user = await ensureTelegramUser(id, id, data.username || null, data.first_name || "Usuario");
  const res = NextResponse.json({ ok: true, userId: user.id });
  setSessionCookie(res, user.id);
  return res;
}
