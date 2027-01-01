import { NextResponse } from "next/server";
import { isErrorResponse, requireApiUser } from "@/lib/api";
import { RecurringImportMigrationError, cancelRecurringImportBatch } from "@/lib/imports/recurring";

export const runtime = "nodejs";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireApiUser();
  if (isErrorResponse(auth)) return auth;
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) {
    return NextResponse.json({ ok: false, error: "ID inválido" }, { status: 400 });
  }
  try {
    const result = await cancelRecurringImportBatch(auth, id);
    if (result.status === "cancelled") return NextResponse.json({ ok: true });
    return NextResponse.json({ ok: false, error: "Esta importación ya fue procesada." }, { status: 409 });
  } catch (err) {
    console.error("[api/recurring-imports/cancel]", err);
    const message =
      err instanceof RecurringImportMigrationError
        ? "La importación de recurrentes no está disponible en este momento. Inténtalo más tarde."
        : "No se pudo cancelar la importación. Inténtalo de nuevo en un rato.";
    return NextResponse.json({ ok: false, error: message }, { status: 400 });
  }
}
