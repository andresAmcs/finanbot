import { NextResponse } from "next/server";
import { isErrorResponse, requireApiUser } from "@/lib/api";
import { getLinkedAccount } from "@/lib/link";

export async function GET() {
  const auth = await requireApiUser();
  if (isErrorResponse(auth)) return auth;
  try {
    return NextResponse.json({ ok: true, ...(await getLinkedAccount(auth)) });
  } catch (err) {
    console.error("[auth/link/status]", err);
    return NextResponse.json({ ok: false, error: "No se pudo consultar el estado" }, { status: 500 });
  }
}
