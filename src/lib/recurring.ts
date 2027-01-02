import { todayInBogota, toNumber } from "./format";
import { markOnboardingStep } from "./onboarding";
import { nextDueFor, normalizeDaysOfMonth } from "./recurrence";
import { db } from "./supabase";
import type { Frequency, RecurringRuleRow } from "./types";

export { advanceDueForRule, formatDaysOfMonth, nextDueFor, normalizeDaysOfMonth } from "./recurrence";

export class RecurringMigrationError extends Error {
  constructor() {
    super("Falta ejecutar la migración 008_onboarding_recurring.sql en Supabase SQL Editor");
    this.name = "RecurringMigrationError";
  }
}

function isMissing(error: { code?: string } | null | undefined): boolean {
  return Boolean(error && (error.code === "42P01" || error.code === "PGRST205" || error.code === "PGRST202" || error.code === "42883"));
}

export interface CreateRecurringInput {
  name: string;
  type: "expense" | "income";
  amount: number;
  accountId: string;
  categoryId?: string | null;
  frequency: Frequency;
  dayOfMonth?: number | null;
  daysOfMonth?: number[] | null;
  nextDue?: string;
  confirmBeforePosting?: boolean;
}

export async function createRecurringRule(userId: number, input: CreateRecurringInput): Promise<RecurringRuleRow> {
  const today = todayInBogota();
  let days: number[] = [];
  if (input.frequency === "monthly") {
    days = normalizeDaysOfMonth(
      input.daysOfMonth && input.daysOfMonth.length
        ? input.daysOfMonth
        : input.dayOfMonth ?? [Number(today.slice(8, 10))],
    );
    if (!days.length) days = [Number(today.slice(8, 10)) || 1];
  }
  const dayOfMonth =
    input.frequency === "monthly" ? days[0] : input.dayOfMonth != null ? Math.min(28, Math.max(1, input.dayOfMonth)) : null;
  const nextDue = input.nextDue ?? nextDueFor(input.frequency, input.frequency === "monthly" ? days : dayOfMonth, today);
  const { data, error } = await db()
    .from("recurring_rules")
    .insert({
      user_id: userId,
      name: input.name.trim().slice(0, 100),
      type: input.type,
      amount: input.amount,
      account_id: input.accountId,
      category_id: input.categoryId ?? null,
      frequency: input.frequency,
      day_of_month: dayOfMonth,
      days_of_month: input.frequency === "monthly" ? days : [],
      next_due: nextDue,
      confirm_before_posting: input.confirmBeforePosting ?? true,
    })
    .select()
    .single();
  if (error) {
    if (isMissing(error)) throw new RecurringMigrationError();
    throw error;
  }

  // El onboarding no debe fallar si la migración 008 aún no se ejecutó.
  try {
    await markOnboardingStep(userId, "recurring");
  } catch (err) {
    console.warn("[recurring] No se marcó el paso recurring del onboarding:", err instanceof Error ? err.message : err);
  }
  return data as RecurringRuleRow;
}

export interface PendingRecurringRow {
  id: string;
  user_id: number;
  name: string;
  type: "expense" | "income";
  amount: number | string;
  account_id: string | null;
  category_id: string | null;
  frequency: Frequency;
  day_of_month: number | null;
  days_of_month?: number[] | null;
  next_due: string;
  confirm_before_posting: boolean;
  status: "pending" | "confirmed" | "cancelled";
  expires_at: string;
}

export interface PendingRecurringInput {
  userId: number;
  name: string;
  type: "expense" | "income";
  amount: number;
  account_id: string | null;
  category_id: string | null;
  frequency: Frequency;
  day_of_month: number | null;
  days_of_month?: number[] | null;
  next_due: string;
  confirm_before_posting: boolean;
}

export async function createPendingRecurring(input: PendingRecurringInput): Promise<PendingRecurringRow> {
  const now = new Date().toISOString();
  await db()
    .from("pending_recurring")
    .delete()
    .eq("user_id", input.userId)
    .lt("expires_at", now)
    .then(() => undefined, () => undefined);

  const { data, error } = await db()
    .from("pending_recurring")
    .insert({
      user_id: input.userId,
      name: input.name,
      type: input.type,
      amount: input.amount,
      account_id: input.account_id,
      category_id: input.category_id,
      frequency: input.frequency,
      day_of_month: input.day_of_month,
      days_of_month:
        input.days_of_month && input.days_of_month.length
          ? normalizeDaysOfMonth(input.days_of_month)
          : input.day_of_month
            ? [input.day_of_month]
            : [],
      next_due: input.next_due,
      confirm_before_posting: input.confirm_before_posting,
    })
    .select()
    .single();
  if (error) {
    if (isMissing(error)) throw new RecurringMigrationError();
    throw error;
  }
  return data as PendingRecurringRow;
}

export async function claimPendingRecurring(id: string, userId: number): Promise<PendingRecurringRow | null> {
  const now = new Date().toISOString();
  const { data, error } = await db()
    .from("pending_recurring")
    .update({ status: "confirmed" })
    .eq("id", id)
    .eq("user_id", userId)
    .eq("status", "pending")
    .gt("expires_at", now)
    .select()
    .maybeSingle();
  if (error) {
    if (isMissing(error)) throw new RecurringMigrationError();
    throw error;
  }
  return (data as PendingRecurringRow | null) ?? null;
}

export async function releasePendingRecurring(id: string, userId: number): Promise<void> {
  await db()
    .from("pending_recurring")
    .update({ status: "pending" })
    .eq("id", id)
    .eq("user_id", userId)
    .eq("status", "confirmed");
}

export async function cancelPendingRecurring(id: string, userId: number): Promise<boolean> {
  const { data, error } = await db()
    .from("pending_recurring")
    .update({ status: "cancelled" })
    .eq("id", id)
    .eq("user_id", userId)
    .eq("status", "pending")
    .select("id")
    .maybeSingle();
  if (error) {
    if (isMissing(error)) throw new RecurringMigrationError();
    throw error;
  }
  return Boolean(data);
}

export async function purgeExpiredPendingRecurring(now: Date = new Date()): Promise<number> {
  try {
    const { data, error } = await db()
      .from("pending_recurring")
      .delete()
      .lte("expires_at", now.toISOString())
      .select("id");
    if (error) {
      if (isMissing(error)) return 0;
      throw error;
    }
    return data?.length ?? 0;
  } catch (err) {
    console.error("[recurring] No se pudieron purgar borradores vencidos:", err);
    return 0;
  }
}

export function pendingRecurringAmount(row: PendingRecurringRow): number {
  return toNumber(row.amount);
}
