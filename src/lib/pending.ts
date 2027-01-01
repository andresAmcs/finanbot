import { db } from "./supabase";

export class PendingMigrationError extends Error {
  constructor() {
    super("Falta ejecutar la migración 007_pending_movements.sql en Supabase SQL Editor");
    this.name = "PendingMigrationError";
  }
}

export interface PendingMovement {
  id: string;
  user_id: number;
  chat_id: number;
  amount: number | string;
  description: string;
  occurred_on: string;
  account_id: string | null;
  raw_message: string | null;
  status: "pending" | "confirmed" | "cancelled" | "expired";
  expires_at: string;
}

function isMissingTable(error: { code?: string } | null | undefined): boolean {
  return Boolean(error && (error.code === "42P01" || error.code === "PGRST205"));
}

export async function createPendingMovement(input: {
  userId: number;
  chatId: number;
  amount: number;
  description: string;
  occurredOn: string;
  accountId?: string | null;
  rawMessage?: string | null;
}): Promise<PendingMovement> {
  const now = new Date().toISOString();
  // Limpieza oportunista de pendientes vencidos de este usuario.
  await db()
    .from("pending_transactions")
    .delete()
    .eq("user_id", input.userId)
    .lt("expires_at", now)
    .then(() => undefined, () => undefined);

  const { data, error } = await db()
    .from("pending_transactions")
    .insert({
      user_id: input.userId,
      chat_id: input.chatId,
      amount: input.amount,
      description: input.description,
      occurred_on: input.occurredOn,
      account_id: input.accountId ?? null,
      raw_message: input.rawMessage ?? null,
    })
    .select()
    .single();
  if (error) {
    if (isMissingTable(error)) throw new PendingMigrationError();
    throw error;
  }
  return data as PendingMovement;
}

/** Reclama el pendiente de forma atómica; null si expiró o ya fue procesado. */
export async function claimPendingMovement(id: string, userId: number): Promise<PendingMovement | null> {
  const now = new Date().toISOString();
  const { data, error } = await db()
    .from("pending_transactions")
    .update({ status: "confirmed", resolved_at: now })
    .eq("id", id)
    .eq("user_id", userId)
    .eq("status", "pending")
    .gt("expires_at", now)
    .select()
    .maybeSingle();
  if (error) {
    if (isMissingTable(error)) throw new PendingMigrationError();
    throw error;
  }
  return (data as PendingMovement | null) ?? null;
}

/** Si falla el registro del movimiento, devuelve el pendiente para reintentar. */
export async function releasePendingMovement(id: string, userId: number): Promise<void> {
  await db()
    .from("pending_transactions")
    .update({ status: "pending", resolved_at: null })
    .eq("id", id)
    .eq("user_id", userId)
    .eq("status", "confirmed");
}

export async function cancelPendingMovement(id: string, userId: number): Promise<boolean> {
  const now = new Date().toISOString();
  const { data, error } = await db()
    .from("pending_transactions")
    .update({ status: "cancelled", resolved_at: now })
    .eq("id", id)
    .eq("user_id", userId)
    .eq("status", "pending")
    .select("id")
    .maybeSingle();
  if (error) {
    if (isMissingTable(error)) throw new PendingMigrationError();
    throw error;
  }
  return Boolean(data);
}

export async function purgeExpiredPendingMovements(now: Date = new Date()): Promise<number> {
  try {
    const { data, error } = await db()
      .from("pending_transactions")
      .delete()
      .lte("expires_at", now.toISOString())
      .select("id");
    if (error) {
      if (isMissingTable(error)) return 0;
      throw error;
    }
    return data?.length ?? 0;
  } catch (err) {
    console.error("[pending] No se pudieron purgar pendientes vencidos:", err);
    return 0;
  }
}
