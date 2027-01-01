import { NextResponse } from "next/server";
import { z } from "zod";
import { isErrorResponse, requireApiUser } from "@/lib/api";
import { LoanMigrationError, payLoanInstallment } from "@/lib/loans/repo";

export const runtime = "nodejs";

const Schema = z.object({ installment_id: z.string().uuid() });

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireApiUser();
  if (isErrorResponse(auth)) return auth;
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) {
    return NextResponse.json({ ok: false, error: "ID inválido" }, { status: 400 });
  }
  let body: z.infer<typeof Schema>;
  try {
    body = Schema.parse(await request.json());
  } catch {
    return NextResponse.json({ ok: false, error: "Solicitud inválida." }, { status: 400 });
  }
  try {
    const result = await payLoanInstallment(auth, id, body.installment_id, "web");
    if (result.status === "ok") return NextResponse.json({ ok: true, result });
    if (result.status === "already_paid") {
      return NextResponse.json({ ok: false, error: "Esta cuota ya fue pagada." }, { status: 409 });
    }
    if (result.status === "loan_not_active") {
      return NextResponse.json({ ok: false, error: "Este préstamo ya no está activo." }, { status: 409 });
    }
    if (result.status === "not_next") {
      return NextResponse.json({ ok: false, error: "Primero registra el pago de la cuota anterior." }, { status: 409 });
    }
    if (result.status === "not_found" || result.status === "loan_not_found") {
      return NextResponse.json({ ok: false, error: "No encontré esa cuota o préstamo." }, { status: 404 });
    }
    return NextResponse.json({ ok: false, error: "No se pudo registrar el pago." }, { status: 400 });
  } catch (err) {
    console.error("[api/loans/payment]", err);
    const message =
      err instanceof LoanMigrationError
        ? "Los préstamos no están disponibles en este momento. Inténtalo más tarde."
        : "No se pudo registrar el pago. Inténtalo de nuevo en un rato.";
    return NextResponse.json({ ok: false, error: message }, { status: 400 });
  }
}
