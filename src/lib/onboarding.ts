import { todayInBogota } from "./format";
import { db } from "./supabase";

export class OnboardingMigrationError extends Error {
  constructor() {
    super("Falta ejecutar la migración 008_onboarding_recurring.sql en Supabase SQL Editor");
    this.name = "OnboardingMigrationError";
  }
}

export type OnboardingStep = "balances" | "recurring" | "movements" | "dismiss";

export interface OnboardingState {
  balancesDone: boolean;
  recurringDone: boolean;
  movementsDone: boolean;
  dismissed: boolean;
  allDone: boolean;
}

function isMissing(error: { code?: string } | null | undefined): boolean {
  return Boolean(error && (error.code === "42P01" || error.code === "PGRST205" || error.code === "PGRST202" || error.code === "42883"));
}

/** Combina el estado guardado con señales reales (movimientos y recurrentes existentes). */
export async function getOnboardingState(userId: number): Promise<OnboardingState> {
  const [stateRes, txRes, rulesRes] = await Promise.all([
    db().from("user_onboarding").select("*").eq("user_id", userId).maybeSingle(),
    db().from("transactions").select("id").eq("user_id", userId).neq("source", "system").limit(1),
    db().from("recurring_rules").select("id").eq("user_id", userId).eq("active", true).limit(1),
  ]);

  if (stateRes.error && isMissing(stateRes.error)) {
    // Antes de ejecutar la migración 008: se infiere lo posible sin romper la app.
    const movementsDone = (txRes.data?.length ?? 0) > 0;
    const recurringDone = (rulesRes.data?.length ?? 0) > 0;
    return { balancesDone: false, recurringDone, movementsDone, dismissed: false, allDone: false };
  }
  if (stateRes.error) throw stateRes.error;
  if (txRes.error) throw txRes.error;
  if (rulesRes.error) throw rulesRes.error;

  const row = stateRes.data as
    | { balances_done: boolean; recurring_done: boolean; movements_done: boolean; dismissed: boolean }
    | null;
  const balancesDone = Boolean(row?.balances_done);
  const recurringDone = Boolean(row?.recurring_done) || (rulesRes.data?.length ?? 0) > 0;
  const movementsDone = Boolean(row?.movements_done) || (txRes.data?.length ?? 0) > 0;
  const dismissed = Boolean(row?.dismissed);
  return {
    balancesDone,
    recurringDone,
    movementsDone,
    dismissed,
    allDone: balancesDone && recurringDone && movementsDone,
  };
}

export async function markOnboardingStep(userId: number, step: OnboardingStep): Promise<void> {
  const patch: Record<string, boolean | string | number> = { updated_at: new Date().toISOString() };
  if (step === "balances") patch.balances_done = true;
  if (step === "recurring") patch.recurring_done = true;
  if (step === "movements") patch.movements_done = true;
  if (step === "dismiss") patch.dismissed = true;

  const { error } = await db()
    .from("user_onboarding")
    .upsert({ user_id: userId, ...patch }, { onConflict: "user_id" });
  if (error) {
    if (isMissing(error)) throw new OnboardingMigrationError();
    throw error;
  }
}

export async function saveInitialBalances(
  userId: number,
  balances: Array<{ account_id: string; balance: number }>,
): Promise<{ adjusted: number }> {
  const { data, error } = await db().rpc("save_initial_balances", {
    p_user_id: userId,
    p_balances: balances,
    p_today: todayInBogota(),
  });
  if (error) {
    if (isMissing(error)) throw new OnboardingMigrationError();
    throw error;
  }
  const result = (data || {}) as { status?: string; adjusted?: number };
  if (result.status !== "ok") throw new Error("No se pudieron guardar los saldos iniciales");
  return { adjusted: result.adjusted ?? 0 };
}
