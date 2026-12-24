import { NextResponse } from "next/server";
import { isErrorResponse, requireApiUser } from "@/lib/api";
import { getLinkedAccount } from "@/lib/link";
import { issueLinkCode } from "@/lib/login-codes";
import { consumeAuthAttempt } from "@/lib/rate-limit";
import { findWebAccountByUserId } from "@/lib/web-auth";

/** Genera un código para vincular el Telegram actual con la cuenta web autenticada por correo. */
export async function POST() {
  const auth = await requireApiUser();
  if (isErrorResponse(auth)) return auth;
  try {
    if (!(await consumeAuthAttempt(`linkstart:${auth}`, 20))) {
      return NextResponse.json(
        { ok: false, error: "Demasiados códigos generados. Inténtalo de nuevo en unos minutos." },
        { status: 429 },
      );
    }
    const account = await findWebAccountByUserId(auth);
    if (!account) {
      return NextResponse.json(
        { ok: false, error: "Inicia sesión con tu correo y contraseña para vincular Telegram a tu cuenta web." },
        { status: 400 },
      );
    }
    const linked = await getLinkedAccount(auth);
    if (linked.linked) {
      return NextResponse.json(
        { ok: false, error: "Esta cuenta web ya tiene un Telegram vinculado" },
        { status: 409 },
      );
    }
    const code = await issueLinkCode(auth);
    return NextResponse.json({ ok: true, code, expiresInMinutes: 10 });
  } catch (err) {
    console.error("[auth/link/start]", err);
    return NextResponse.json({ ok: false, error: "No se pudo generar el código" }, { status: 500 });
  }
}
