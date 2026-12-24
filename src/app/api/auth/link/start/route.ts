import { NextResponse } from "next/server";
import { isErrorResponse, requireApiUser } from "@/lib/api";
import { getLinkedAccount } from "@/lib/link";
import { issueLinkCode } from "@/lib/login-codes";

/** Genera un código para vincular el Telegram actual con la cuenta web autenticada. */
export async function POST() {
  const auth = await requireApiUser();
  if (isErrorResponse(auth)) return auth;
  try {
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
