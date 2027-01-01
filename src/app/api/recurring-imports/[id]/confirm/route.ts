import { NextResponse } from "next/server";
import { isErrorResponse, requireApiUser } from "@/lib/api";
import { RecurringImportMigrationError, confirmRecurringImportBatch } from "@/lib/imports/recurring";

export const runtime = "nodejs";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireApiUser();
  if (isErrorResponse(auth)) return auth;
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) {
    return NextResponse.json({ ok: false, error: "ID inválido" }, { status: 400 });
  }
  try {
    const result = await confirmRecurringImportBatch(auth, id);
    if (result.status === "ok") {
      return NextResponse.json({ ok: true, created: result.created ?? 0 });
    }
    if (result.status === "already_confirmed") {
      return NextResponse.json({ ok: false, error: "Estos recurrentes ya habían sido creados." }, { status: 409 });
    }
    if (result.status === "cancelled") {
      return NextResponse.json({ ok: false, error: "Esta importación fue cancelada." }, { status: 409 });
    }
    if (result.status === "expired") {
      return NextResponse.json({ ok: false, error: "Esta importación expiró. Vuelve a analizar el archivo." }, { status: 410 });
    }
    return NextResponse.json({ ok: false, error: "No encontré esa importación." }, { status: 404 });
  } catch (err) {
    console.error("[api/recurring-imports/confirm]", err);
    const message =
      err instanceof RecurringImportMigrationError
        ? "La importación de recurrentes no está disponible en este momento. Inténtalo más tarde."
        : "No se pudieron crear los recurrentes. Inténtalo de nuevo en un rato.";
    return NextResponse.json({ ok: false, error: message }, { status: 400 });
  }
}
