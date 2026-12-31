import { NextResponse } from "next/server";
import { isErrorResponse, requireApiUser } from "@/lib/api";
import { cancelImportBatch } from "@/lib/imports/batches";
import { friendlyImportError } from "@/lib/imports/friendly";

export const runtime = "nodejs";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireApiUser();
  if (isErrorResponse(auth)) return auth;

  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) {
    return NextResponse.json({ ok: false, error: "ID inválido" }, { status: 400 });
  }

  try {
    const result = await cancelImportBatch(auth, id);
    if (result.status === "cancelled") {
      return NextResponse.json({ ok: true });
    }
    return NextResponse.json({ ok: false, error: "Esta importación ya fue procesada." }, { status: 409 });
  } catch (err) {
    console.error("[api/imports/cancel]", err);
    return NextResponse.json({ ok: false, error: friendlyImportError(err) }, { status: 400 });
  }
}
