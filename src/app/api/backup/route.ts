import { NextResponse } from "next/server";
import { isErrorResponse, requireApiUser } from "@/lib/api";
import { BackupMigrationError, getActiveBackup } from "@/lib/backup";

export async function GET() {
  const auth = await requireApiUser();
  if (isErrorResponse(auth)) return auth;
  try {
    const backup = await getActiveBackup(auth);
    return NextResponse.json({ ok: true, backup });
  } catch (err) {
    if (err instanceof BackupMigrationError) {
      console.error("[api/backup]", err.message);
      return NextResponse.json({ ok: true, backup: null });
    }
    console.error("[api/backup]", err);
    return NextResponse.json(
      { ok: false, error: "No se pudo consultar el respaldo en este momento." },
      { status: 400 },
    );
  }
}
