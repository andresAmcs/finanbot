import { NextResponse } from "next/server";
import { z } from "zod";
import { isErrorResponse, requireApiUser } from "@/lib/api";
import { calculateLoan, LoanMathError } from "@/lib/loans/math";
import {
  createLoan,
  getLoansOverview,
  LoanMigrationError,
  summarizeLoanBalances,
} from "@/lib/loans/repo";

export const runtime = "nodejs";

const CreateSchema = z.object({
  name: z.string().trim().min(1, "Ingresa un nombre.").max(120),
  direction: z.enum(["debt", "receivable"]),
  mode: z.enum(["payment", "term", "rate", "principal"]),
  principal: z.number().finite().positive().optional(),
  ratePct: z.number().finite().min(0).optional(),
  rateType: z.enum(["EA", "monthly"]),
  termMonths: z.number().int().min(1).max(600).optional(),
  payment: z.number().finite().positive().optional(),
  firstDue: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha de primera cuota inválida."),
  account_id: z.string().uuid().nullable().optional(),
  category_id: z.string().uuid().nullable().optional(),
});

export async function GET() {
  const auth = await requireApiUser();
  if (isErrorResponse(auth)) return auth;
  try {
    const overviews = await getLoansOverview(auth);
    return NextResponse.json({
      ok: true,
      loans: overviews,
      totals: summarizeLoanBalances(overviews),
    });
  } catch (err) {
    if (err instanceof LoanMigrationError) {
      console.error("[api/loans]", err.message);
      return NextResponse.json({ ok: true, loans: [], totals: { debtBalance: 0, receivableBalance: 0 } });
    }
    console.error("[api/loans]", err);
    return NextResponse.json({ ok: false, error: "No se pudieron cargar los préstamos." }, { status: 400 });
  }
}

export async function POST(request: Request) {
  const auth = await requireApiUser();
  if (isErrorResponse(auth)) return auth;
  try {
    const body = CreateSchema.parse(await request.json());
    const calculation = calculateLoan({
      mode: body.mode,
      principal: body.principal,
      ratePct: body.ratePct,
      rateType: body.rateType,
      termMonths: body.termMonths,
      payment: body.payment,
    });
    const loan = await createLoan(auth, {
      name: body.name,
      direction: body.direction,
      calculation,
      firstDue: body.firstDue,
      accountId: body.account_id ?? null,
      categoryId: body.category_id ?? null,
    });
    return NextResponse.json({ ok: true, loan, calculation });
  } catch (err) {
    console.error("[api/loans/create]", err);
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { ok: false, error: err.issues[0]?.message || "Datos inválidos." },
        { status: 400 },
      );
    }
    if (err instanceof LoanMathError) {
      return NextResponse.json({ ok: false, error: err.message }, { status: 400 });
    }
    if (err instanceof LoanMigrationError) {
      return NextResponse.json(
        { ok: false, error: "Los préstamos no están disponibles en este momento. Inténtalo más tarde." },
        { status: 400 },
      );
    }
    return NextResponse.json(
      { ok: false, error: "No se pudo crear el préstamo. Inténtalo de nuevo en un rato." },
      { status: 400 },
    );
  }
}
