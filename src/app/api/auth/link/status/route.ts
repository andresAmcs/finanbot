import { NextResponse } from "next/server";
import { isErrorResponse, requireApiUser } from "@/lib/api";
import { getLinkedAccount } from "@/lib/link";
import { findWebAccountByUserId } from "@/lib/web-auth";

export async function GET() {
  const auth = await requireApiUser();
  if (isErrorResponse(auth)) return auth;
  try {
    const account = await findWebAccountByUserId(auth);
    if (!account) {
      return NextResponse.json({
        ok: true,
        isWebAccount: false,
        linked: false,
        telegramUserId: null,
        username: null,
      });
    }
    return NextResponse.json({
      ok: true,
      isWebAccount: true,
      email: account.email,
      ...(await getLinkedAccount(auth)),
    });
  } catch (err) {
    console.error("[auth/link/status]", err);
    return NextResponse.json({ ok: false, error: "No se pudo consultar el estado" }, { status: 500 });
  }
}
