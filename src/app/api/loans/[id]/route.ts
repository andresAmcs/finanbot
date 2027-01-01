import { NextResponse } from "next/server";
import { isErrorResponse, requireApiUser } from "@/lib/api";
import { getLoanDetail, LoanMigrationError } from "@/lib/loans/repo";

export const runtime = "nodejs";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireApiUser();
  if (isErrorResponse(auth)) return auth;
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) {
    return NextResponse.json({ ok: false, error: "ID inválido" }, { status: 400 });
  }
  try {
    const detail = await getLoanDetail(auth, id);
    if (!detail) return NextResponse.json({ ok: false, error: "No encontré ese préstamo." }, { status: 404 });
    return NextResponse.json({ ok: true, ...detail });
  } catch (err) {
    console.error("[api/loans/detail]", err);
    const message =
      err instanceof LoanMigrationError
        ? "Los préstamos no están disponibles en este momento. Inténtalo más tarde."
        : "No se pudo cargar el préstamo.";
    return NextResponse.json({ ok: false, error: message }, { status: 400 });
  }
}
