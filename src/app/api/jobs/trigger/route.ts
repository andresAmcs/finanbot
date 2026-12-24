import { NextResponse } from "next/server";
import { getAuthenticatedUserId } from "@/lib/auth";
import { runJobs } from "@/lib/jobs/run";

export const maxDuration = 60;

export async function POST() {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ ok: false, error: "No autenticado" }, { status: 401 });
  // El botón "Probar notificaciones" solo ejecuta los avisos del usuario autenticado.
  const results = await runJobs(new Date(), [userId]);
  return NextResponse.json({ ok: true, actions: results.flatMap((r) => r.actions) });
}
