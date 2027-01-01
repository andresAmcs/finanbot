import { NextResponse } from "next/server";
import { z } from "zod";
import { isErrorResponse, requireApiUser } from "@/lib/api";
import { markOnboardingStep, OnboardingMigrationError } from "@/lib/onboarding";

export const runtime = "nodejs";

const Schema = z.object({
  step: z.enum(["balances", "recurring", "movements", "dismiss"]),
});

export async function POST(request: Request) {
  const auth = await requireApiUser();
  if (isErrorResponse(auth)) return auth;
  let step: "balances" | "recurring" | "movements" | "dismiss";
  try {
    step = Schema.parse(await request.json()).step;
  } catch {
    return NextResponse.json({ ok: false, error: "Solicitud inválida." }, { status: 400 });
  }
  try {
    await markOnboardingStep(auth, step);
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[api/onboarding/step]", err);
    const message =
      err instanceof OnboardingMigrationError
        ? "La puesta a punto no está disponible en este momento. Inténtalo más tarde."
        : "No se pudo actualizar la puesta a punto. Inténtalo de nuevo en un rato.";
    return NextResponse.json({ ok: false, error: message }, { status: 400 });
  }
}
