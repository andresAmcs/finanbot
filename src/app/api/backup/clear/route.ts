import { NextResponse } from "next/server";
import { isErrorResponse, requireApiUser } from "@/lib/api";
import { BackupMigrationError, clearFinanceData } from "@/lib/backup";
import { consumeAuthAttempt } from "@/lib/rate-limit";

export const runtime = "nodejs";

export async function POST() {
  const auth = await requireApiUser();
  if (isErrorResponse(auth)) return auth;

  if (!(await consumeAuthAttempt(`clear-finance:${auth}`, 10, 60 * 60))) {
    return NextResponse.json(
      { ok: false, error: "Demasiados intentos seguidos. Inténtalo de nuevo más tarde." },
      { status: 429 },
    );
  }

  try {
    const result = await clearFinanceData(auth);
    return NextResponse.json({
      ok: true,
      backup: { id: result.backupId, expiresAt: result.expiresAt },
    });
  } catch (err) {
    console.error("[api/backup/clear]", err);
    const message =
      err instanceof BackupMigrationError
        ? "La limpieza de datos no está disponible en este momento. Inténtalo más tarde."
        : "No se pudieron limpiar los datos. Inténtalo de nuevo en un rato.";
    return NextResponse.json({ ok: false, error: message }, { status: 400 });
  }
}
