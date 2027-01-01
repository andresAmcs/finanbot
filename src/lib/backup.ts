import { DEFAULT_ACCOUNTS, DEFAULT_CATEGORIES } from "./defaults";
import { db } from "./supabase";

export class BackupMigrationError extends Error {
  constructor() {
    super("Falta ejecutar la migración 006_clear_finance_data.sql en Supabase SQL Editor");
    this.name = "BackupMigrationError";
  }
}

export interface ActiveBackupInfo {
  id: string;
  createdAt: string;
  expiresAt: string;
  restoredAt: string | null;
  counts: {
    accounts: number;
    categories: number;
    transactions: number;
    recurringRules: number;
  };
}

export interface ClearFinanceResult {
  backupId: string;
  expiresAt: string;
}

export interface RestoreFinanceResult {
  status: "ok" | "not_found" | "expired" | "already_restored";
  accounts?: number;
  transactions?: number;
  recurring_rules?: number;
}

function isMissingSchema(error: { code?: string } | null | undefined): boolean {
  return Boolean(
    error &&
      (error.code === "42P01" ||
        error.code === "PGRST205" ||
        error.code === "42883" ||
        error.code === "PGRST202"),
  );
}

function arrayLength(value: unknown): number {
  return Array.isArray(value) ? value.length : 0;
}

export async function getActiveBackup(userId: number): Promise<ActiveBackupInfo | null> {
  const { data, error } = await db()
    .from("finance_backups")
    .select("id, created_at, expires_at, restored_at, payload")
    .eq("user_id", userId)
    .gt("expires_at", new Date().toISOString())
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    if (isMissingSchema(error)) throw new BackupMigrationError();
    throw error;
  }
  if (!data) return null;
  const payload = (data.payload || {}) as Record<string, unknown>;
  return {
    id: data.id as string,
    createdAt: data.created_at as string,
    expiresAt: data.expires_at as string,
    restoredAt: (data.restored_at as string | null) ?? null,
    counts: {
      accounts: arrayLength(payload.accounts),
      categories: arrayLength(payload.categories),
      transactions: arrayLength(payload.transactions),
      recurringRules: arrayLength(payload.recurring_rules),
    },
  };
}

export async function clearFinanceData(userId: number): Promise<ClearFinanceResult> {
  const defaults = {
    accounts: DEFAULT_ACCOUNTS.map((a) => ({
      name: a.name,
      type: a.type,
      color: a.color,
      icon: a.icon,
      sort_order: a.sort_order,
    })),
    categories: DEFAULT_CATEGORIES.map((c) => ({
      name: c.name,
      kind: c.kind,
      icon: c.icon,
      color: c.color,
      keywords: c.keywords,
      sort_order: c.sort_order,
    })),
  };

  const { data, error } = await db().rpc("clear_finance_data", {
    p_user_id: userId,
    p_defaults: defaults,
  });
  if (error) {
    if (isMissingSchema(error)) throw new BackupMigrationError();
    throw error;
  }
  const result = (data || {}) as { status?: string; backup_id?: string; expires_at?: string };
  if (result.status !== "ok" || !result.backup_id || !result.expires_at) {
    throw new Error("No se pudieron limpiar los datos");
  }

  // Tras limpiar todo, la puesta a punto vuelve a estar disponible y se descartan borradores.
  await Promise.all([
    db().from("user_onboarding").delete().eq("user_id", userId).then(() => undefined, () => undefined),
    db().from("pending_transactions").delete().eq("user_id", userId).then(() => undefined, () => undefined),
    db().from("pending_recurring").delete().eq("user_id", userId).then(() => undefined, () => undefined),
  ]);

  return { backupId: result.backup_id, expiresAt: result.expires_at };
}

export async function restoreFinanceBackup(
  userId: number,
  backupId: string,
): Promise<RestoreFinanceResult> {
  const { data, error } = await db().rpc("restore_finance_backup", {
    p_backup_id: backupId,
    p_user_id: userId,
  });
  if (error) {
    if (isMissingSchema(error)) throw new BackupMigrationError();
    throw error;
  }
  return (data || { status: "not_found" }) as RestoreFinanceResult;
}

/** Elimina los backups vencidos (más de 24 horas). Se ejecuta en cada pasada del cron. */
export async function purgeExpiredBackups(now: Date = new Date()): Promise<number> {
  try {
    const { data, error } = await db()
      .from("finance_backups")
      .delete()
      .lte("expires_at", now.toISOString())
      .select("id");
    if (error) {
      if (isMissingSchema(error)) return 0;
      throw error;
    }
    return data?.length ?? 0;
  } catch (err) {
    console.error("[backup] No se pudieron purgar backups vencidos:", err);
    return 0;
  }
}
