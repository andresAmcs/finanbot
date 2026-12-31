import { NextResponse } from "next/server";
import { isErrorResponse, requireApiUser } from "@/lib/api";
import { confirmImportBatch } from "@/lib/imports/batches";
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
    const result = await confirmImportBatch(auth, id);
    if (result.status === "ok") {
      return NextResponse.json({ ok: true, inserted: result.inserted ?? 0 });
    }
    if (result.status === "already_confirmed") {
      return NextResponse.json({ ok: false, error: "Esta importación ya había sido confirmada." }, { status: 409 });
    }
    if (result.status === "cancelled") {
      return NextResponse.json({ ok: false, error: "Esta importación fue cancelada." }, { status: 409 });
    }
    return NextResponse.json({ ok: false, error: "No encontré esa importación." }, { status: 404 });
  } catch (err) {
    console.error("[api/imports/confirm]", err);
    return NextResponse.json({ ok: false, error: friendlyImportError(err) }, { status: 400 });
  }
}
