import { NextResponse } from "next/server";
import { z } from "zod";
import { isErrorResponse, requireApiUser } from "@/lib/api";
import { OnboardingMigrationError, saveInitialBalances } from "@/lib/onboarding";

export const runtime = "nodejs";

const Schema = z.object({
  balances: z
    .array(
      z.object({
        account_id: z.string().uuid(),
        balance: z.number().finite().min(-1_000_000_000_000).max(1_000_000_000_000),
      }),
    )
    .max(50),
});

export async function POST(request: Request) {
  const auth = await requireApiUser();
  if (isErrorResponse(auth)) return auth;
  try {
    const body = Schema.parse(await request.json());
    const result = await saveInitialBalances(auth, body.balances);
    return NextResponse.json({ ok: true, adjusted: result.adjusted });
  } catch (err) {
    console.error("[api/onboarding/balances]", err);
    const message =
      err instanceof OnboardingMigrationError
        ? "La configuración de saldos no está disponible en este momento. Inténtalo más tarde."
        : err instanceof z.ZodError
          ? "Revisa los saldos ingresados."
          : "No se pudieron guardar los saldos iniciales. Inténtalo de nuevo en un rato.";
    return NextResponse.json({ ok: false, error: message }, { status: 400 });
  }
}
