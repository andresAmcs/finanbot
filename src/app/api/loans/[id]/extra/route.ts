import { NextResponse } from "next/server";
import { z } from "zod";
import { isErrorResponse, requireApiUser } from "@/lib/api";
import { LoanMathError } from "@/lib/loans/math";
import { addLoanExtraPayment, LoanMigrationError } from "@/lib/loans/repo";

export const runtime = "nodejs";

const Schema = z.object({
  amount: z.number().finite().positive("Ingresa un monto mayor a 0."),
  strategy: z.enum(["term", "payment"]),
});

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
  } catch (err) {
    const message = err instanceof z.ZodError ? err.issues[0]?.message : "Solicitud inválida.";
    return NextResponse.json({ ok: false, error: message || "Solicitud inválida." }, { status: 400 });
  }
  try {
    const result = await addLoanExtraPayment(auth, id, body.amount, body.strategy, "web");
    if (result.status === "ok") return NextResponse.json({ ok: true, result });
    if (result.status === "not_found") {
      return NextResponse.json({ ok: false, error: "No encontré ese préstamo." }, { status: 404 });
    }
    if (result.status === "not_active") {
      return NextResponse.json({ ok: false, error: "Este préstamo ya no está activo." }, { status: 409 });
    }
    if (result.status === "invalid_amount") {
      return NextResponse.json({ ok: false, error: "Ingresa un monto mayor a 0." }, { status: 400 });
    }
    return NextResponse.json({ ok: false, error: "No se pudo aplicar el abono." }, { status: 400 });
  } catch (err) {
    console.error("[api/loans/extra]", err);
    if (err instanceof LoanMathError) {
      return NextResponse.json({ ok: false, error: err.message }, { status: 400 });
    }
    const message =
      err instanceof LoanMigrationError
        ? "Los préstamos no están disponibles en este momento. Inténtalo más tarde."
        : err instanceof Error && /préstamo|abono|monto|cuota/i.test(err.message)
          ? err.message
          : "No se pudo aplicar el abono. Inténtalo de nuevo en un rato.";
    return NextResponse.json({ ok: false, error: message }, { status: 400 });
  }
}
