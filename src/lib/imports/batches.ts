import { db } from "../supabase";
import type { ImportBatchRow, ImportItem, ImportSource } from "../types";
import { summarizeImport } from "./extract";

export class ImportMigrationError extends Error {
  constructor() {
    super("Falta ejecutar la migración 005_import_batches.sql en Supabase SQL Editor");
    this.name = "ImportMigrationError";
  }
}

export interface ConfirmImportResult {
  status: "ok" | "already_confirmed" | "cancelled" | "not_found" | "error";
  inserted?: number;
}

export async function createImportBatch(
  userId: number,
  source: ImportSource,
  filename: string | null,
  items: ImportItem[],
): Promise<ImportBatchRow> {
  const summary = summarizeImport(items);
  const { data, error } = await db()
    .from("import_batches")
    .insert({
      user_id: userId,
      source,
      filename: filename ? filename.slice(0, 200) : null,
      items,
      summary,
    })
    .select()
    .single();
  if (error) {
    if (error.code === "42P01" || error.code === "PGRST205") throw new ImportMigrationError();
    throw error;
  }
  return data as ImportBatchRow;
}

export async function getImportBatch(userId: number, batchId: string): Promise<ImportBatchRow | null> {
  const { data, error } = await db()
    .from("import_batches")
    .select("*")
    .eq("id", batchId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) {
    if (error.code === "42P01" || error.code === "PGRST205") throw new ImportMigrationError();
    throw error;
  }
  return (data as ImportBatchRow | null) ?? null;
}

export async function confirmImportBatch(userId: number, batchId: string): Promise<ConfirmImportResult> {
  const { data, error } = await db().rpc("confirm_import_batch", {
    p_batch_id: batchId,
    p_user_id: userId,
  });
  if (error) {
    if (error.code === "42883" || error.code === "PGRST202") throw new ImportMigrationError();
    throw error;
  }
  return (data as ConfirmImportResult) || { status: "error" };
}

export async function cancelImportBatch(userId: number, batchId: string): Promise<{ status: string }> {
  const { data, error } = await db().rpc("cancel_import_batch", {
    p_batch_id: batchId,
    p_user_id: userId,
  });
  if (error) {
    if (error.code === "42883" || error.code === "PGRST202") throw new ImportMigrationError();
    throw error;
  }
  return (data as { status: string }) || { status: "error" };
}
