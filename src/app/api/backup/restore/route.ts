import { NextResponse } from "next/server";
import { z } from "zod";
import { isErrorResponse, requireApiUser } from "@/lib/api";
import { BackupMigrationError, restoreFinanceBackup } from "@/lib/backup";

export const runtime = "nodejs";

const RestoreSchema = z.object({ id: z.string().uuid() });

export async function POST(request: Request) {
  const auth = await requireApiUser();
  if (isErrorResponse(auth)) return auth;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Solicitud inválida." }, { status: 400 });
  }
  const parsed = RestoreSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "Backup inválido." }, { status: 400 });
  }

  try {
    const result = await restoreFinanceBackup(auth, parsed.data.id);
    if (result.status === "ok") {
      return NextResponse.json({
        ok: true,
        restored: {
          accounts: result.accounts ?? 0,
          transactions: result.transactions ?? 0,
          recurringRules: result.recurring_rules ?? 0,
        },
      });
    }
    if (result.status === "expired") {
      return NextResponse.json(
        { ok: false, error: "El backup expiró (pasaron más de 24 horas) y ya no se puede restaurar." },
        { status: 410 },
      );
    }
    if (result.status === "already_restored") {
      return NextResponse.json({ ok: false, error: "Este backup ya fue restaurado." }, { status: 409 });
    }
    return NextResponse.json({ ok: false, error: "No encontré ese backup." }, { status: 404 });
  } catch (err) {
    console.error("[api/backup/restore]", err);
    const message =
      err instanceof BackupMigrationError
        ? "La restauración no está disponible en este momento. Inténtalo más tarde."
        : "No se pudo restaurar el backup. Inténtalo de nuevo en un rato.";
    return NextResponse.json({ ok: false, error: message }, { status: 400 });
  }
}
