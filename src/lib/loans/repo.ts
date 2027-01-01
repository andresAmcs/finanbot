import { todayInBogota, toNumber } from "../format";
import { getAccounts, getCategories } from "../repo";
import { db } from "../supabase";
import type { LoanDirection, LoanInstallmentRow, LoanRow } from "../types";
import {
  addMonthsClamped,
  calculateLoan,
  recalculateAfterExtra,
  round2,
  type ExtraStrategy,
  type LoanCalcInput,
  type LoanCalculation,
  type LoanSolveMode,
  type ScheduleRow,
} from "./math";

export class LoanMigrationError extends Error {
  constructor() {
    super("Falta ejecutar la migración 009_loans.sql en Supabase SQL Editor");
    this.name = "LoanMigrationError";
  }
}

function isMissing(error: { code?: string } | null | undefined): boolean {
  return Boolean(
    error &&
      (error.code === "42P01" ||
        error.code === "PGRST205" ||
        error.code === "42883" ||
        error.code === "PGRST202"),
  );
}

export interface LoanOverview {
  loan: LoanRow;
  paidCount: number;
  remainingCount: number;
  nextDue: string | null;
  nextInstallment: LoanInstallmentRow | null;
  totalInterestPaid: number;
  totalInterestRemaining: number;
  totalPaid: number;
}

export interface LoanDetail {
  loan: LoanRow;
  installments: LoanInstallmentRow[];
}

export interface CreateLoanInput {
  name: string;
  direction: LoanDirection;
  calculation: LoanCalculation;
  firstDue: string;
  accountId?: string | null;
  categoryId?: string | null;
}

export async function listLoans(userId: number): Promise<LoanRow[]> {
  const { data, error } = await db()
    .from("loans")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });
  if (error) {
    if (isMissing(error)) return [];
    throw error;
  }
  return (data || []) as LoanRow[];
}

export async function getLoansOverview(userId: number): Promise<LoanOverview[]> {
  const { data: loansData, error: loansError } = await db()
    .from("loans")
    .select("*")
    .eq("user_id", userId)
    .eq("status", "active")
    .order("created_at", { ascending: false });
  if (loansError) {
    if (isMissing(loansError)) return [];
    throw loansError;
  }
  const loans = (loansData || []) as LoanRow[];
  if (!loans.length) return [];

  const { data: instData, error: instError } = await db()
    .from("loan_installments")
    .select("*")
    .eq("user_id", userId)
    .in("loan_id", loans.map((l) => l.id))
    .order("number", { ascending: true });
  if (instError) throw instError;

  const installments = (instData || []) as LoanInstallmentRow[];
  return loans.map((loan) => {
    const own = installments.filter((i) => i.loan_id === loan.id);
    const pending = own.filter((i) => i.status === "pending");
    const paid = own.filter((i) => i.status === "paid");
    return {
      loan,
      paidCount: paid.length,
      remainingCount: pending.length,
      nextDue: pending[0]?.due_date ?? null,
      nextInstallment: pending[0] ?? null,
      totalInterestPaid: round2(paid.reduce((sum, i) => sum + toNumber(i.interest), 0)),
      totalInterestRemaining: round2(pending.reduce((sum, i) => sum + toNumber(i.interest), 0)),
      totalPaid: round2(paid.reduce((sum, i) => sum + toNumber(i.payment), 0)),
    };
  });
}

export async function getLoanDetail(userId: number, loanId: string): Promise<LoanDetail | null> {
  const { data: loan, error } = await db()
    .from("loans")
    .select("*")
    .eq("id", loanId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) {
    if (isMissing(error)) throw new LoanMigrationError();
    throw error;
  }
  if (!loan) return null;
  const { data: inst, error: instError } = await db()
    .from("loan_installments")
    .select("*")
    .eq("loan_id", loanId)
    .eq("user_id", userId)
    .order("number", { ascending: true });
  if (instError) throw instError;
  return { loan: loan as LoanRow, installments: (inst || []) as LoanInstallmentRow[] };
}

export async function createLoan(userId: number, input: CreateLoanInput): Promise<LoanRow> {
  const [accounts, categories] = await Promise.all([getAccounts(userId), getCategories(userId)]);
  const account = accounts.find((a) => a.id === input.accountId) ?? accounts[0];
  if (!account) throw new Error("No tienes cuentas activas para asociar el préstamo.");

  const kind = input.direction === "debt" ? "expense" : "income";
  const category =
    categories.find((c) => c.id === input.categoryId && c.kind === kind) ??
    categories.find((c) => c.kind === kind && c.name.startsWith("Otros")) ??
    categories.find((c) => c.kind === kind) ??
    null;

  const calc = input.calculation;
  const firstDue = input.firstDue;
  const day = Math.min(28, Math.max(1, Number(firstDue.slice(8, 10)) || 1));

  const { data: loan, error } = await db()
    .from("loans")
    .insert({
      user_id: userId,
      name: input.name.trim().slice(0, 120),
      direction: input.direction,
      principal: calc.principal,
      rate_type: calc.rateType,
      rate_pct: calc.ratePct,
      monthly_rate: calc.monthlyRate,
      term_months: calc.termMonths,
      payment_amount: calc.payment,
      current_balance: calc.principal,
      first_due: firstDue,
      day_of_month: day,
      account_id: account.id,
      category_id: category?.id ?? null,
      status: "active",
    })
    .select()
    .single();
  if (error) {
    if (isMissing(error)) throw new LoanMigrationError();
    throw error;
  }

  const rows = calc.schedule.map((row) => ({
    loan_id: loan.id,
    user_id: userId,
    number: row.number,
    due_date: addMonthsClamped(firstDue, row.number - 1),
    opening_balance: row.openingBalance,
    interest: row.interest,
    principal: row.principal,
    payment: row.payment,
    ending_balance: row.endingBalance,
    status: "pending",
  }));

  try {
    for (let i = 0; i < rows.length; i += 200) {
      const chunk = rows.slice(i, i + 200);
      const { error: insertError } = await db().from("loan_installments").insert(chunk);
      if (insertError) throw insertError;
    }
  } catch (err) {
    // Si falla el cronograma, no dejar un préstamo huérfano.
    await db().from("loans").delete().eq("id", loan.id).eq("user_id", userId);
    if (isMissing(err as { code?: string })) throw new LoanMigrationError();
    throw err;
  }

  return loan as LoanRow;
}

export interface LoanCalcInputWithMeta extends LoanCalcInput {
  firstDue?: string;
}

export function calculateFromApi(input: {
  mode: LoanSolveMode;
  principal?: number;
  ratePct?: number;
  rateType: "EA" | "monthly";
  termMonths?: number;
  payment?: number;
}): LoanCalculation {
  return calculateLoan(input);
}

export interface PayLoanResult {
  status: string;
  loan_status?: string;
  current_balance?: number;
  installment_number?: number;
  payment?: number;
  transaction_id?: string;
}

export async function payLoanInstallment(
  userId: number,
  loanId: string,
  installmentId: string,
  source: "web" | "telegram" = "web",
): Promise<PayLoanResult> {
  const { data, error } = await db().rpc("pay_loan_installment", {
    p_loan_id: loanId,
    p_installment_id: installmentId,
    p_user_id: userId,
    p_today: todayInBogota(),
    p_source: source,
  });
  if (error) {
    if (isMissing(error)) throw new LoanMigrationError();
    throw error;
  }
  return (data || { status: "error" }) as PayLoanResult;
}

export interface ExtraPaymentResult {
  status: string;
  loan_status?: string;
  current_balance?: number;
  payment?: number;
  term_months?: number;
  paid_amount?: number;
  transaction_id?: string;
}

interface ExtraInstallmentPayload {
  number: number;
  due_date: string;
  opening_balance: number;
  interest: number;
  principal: number;
  payment: number;
  ending_balance: number;
}

export async function addLoanExtraPayment(
  userId: number,
  loanId: string,
  amount: number,
  strategy: ExtraStrategy,
  source: "web" | "telegram" = "web",
): Promise<ExtraPaymentResult> {
  const detail = await getLoanDetail(userId, loanId);
  if (!detail) throw new Error("Préstamo no encontrado.");
  const { loan, installments } = detail;
  if (loan.status !== "active") throw new Error("Este préstamo ya no está activo.");
  if (!Number.isFinite(amount) || amount <= 0) throw new Error("Ingresa un monto mayor a 0.");

  const balance = round2(toNumber(loan.current_balance));
  const applied = Math.min(round2(amount), balance);
  if (applied <= 0) throw new Error("El préstamo ya está pagado.");

  const newBalance = round2(Math.max(0, balance - applied));
  let newPayment = Math.max(0.01, round2(toNumber(loan.payment_amount)));
  let newTerm = loan.term_months;
  let newInstallments: ExtraInstallmentPayload[] = [];

  const pending = installments
    .filter((i) => i.status === "pending")
    .sort((a, b) => a.number - b.number);
  const paidCount = installments.filter((i) => i.status === "paid").length;

  if (newBalance > 0.01) {
    if (!pending.length) throw new Error("No hay cuotas pendientes para recalcular.");
    const recalc = recalculateAfterExtra({
      balance: newBalance,
      monthlyRate: toNumber(loan.monthly_rate),
      remainingPeriods: pending.length,
      currentPayment: toNumber(loan.payment_amount),
      strategy,
    });
    newPayment = strategy === "payment" ? recalc.payment : round2(toNumber(loan.payment_amount));
    newTerm = strategy === "payment" ? loan.term_months : paidCount + recalc.termMonths;
    const nextDue = pending[0].due_date;
    newInstallments = recalc.schedule.map((row: ScheduleRow, index: number) => ({
      number: paidCount + row.number,
      due_date: addMonthsClamped(nextDue, index),
      opening_balance: row.openingBalance,
      interest: row.interest,
      principal: row.principal,
      payment: row.payment,
      ending_balance: row.endingBalance,
    }));
  }

  const { data, error } = await db().rpc("apply_loan_extra_payment", {
    p_loan_id: loanId,
    p_user_id: userId,
    p_amount: applied,
    p_new_payment: newPayment,
    p_new_term: newTerm,
    p_installments: newInstallments,
    p_today: todayInBogota(),
    p_source: source,
  });
  if (error) {
    if (isMissing(error)) throw new LoanMigrationError();
    throw error;
  }
  return (data || { status: "error" }) as ExtraPaymentResult;
}

export interface DueLoanInstallment {
  loan: LoanRow;
  installment: LoanInstallmentRow;
}

export async function getDueLoanInstallments(userId: number, today: string = todayInBogota()): Promise<DueLoanInstallment[]> {
  const { data: loansData, error: loansError } = await db()
    .from("loans")
    .select("*")
    .eq("user_id", userId)
    .eq("status", "active");
  if (loansError) {
    if (isMissing(loansError)) return [];
    throw loansError;
  }
  const loans = (loansData || []) as LoanRow[];
  if (!loans.length) return [];

  const { data: instData, error: instError } = await db()
    .from("loan_installments")
    .select("*")
    .eq("user_id", userId)
    .in("loan_id", loans.map((l) => l.id))
    .eq("status", "pending")
    .lte("due_date", today)
    .order("due_date", { ascending: true });
  if (instError) throw instError;

  const byId = new Map(loans.map((l) => [l.id, l]));
  const result: DueLoanInstallment[] = [];
  const seenLoans = new Set<string>();
  for (const row of (instData || []) as LoanInstallmentRow[]) {
    if (seenLoans.has(row.loan_id)) continue;
    const loan = byId.get(row.loan_id);
    if (loan) {
      seenLoans.add(row.loan_id);
      result.push({ loan, installment: row });
    }
  }
  return result;
}

export interface LoansTotals {
  debtBalance: number;
  receivableBalance: number;
}

export function summarizeLoanBalances(overviews: LoanOverview[]): LoansTotals {
  let debtBalance = 0;
  let receivableBalance = 0;
  for (const item of overviews) {
    const balance = toNumber(item.loan.current_balance);
    if (item.loan.direction === "debt") debtBalance += balance;
    else receivableBalance += balance;
  }
  return {
    debtBalance: round2(debtBalance),
    receivableBalance: round2(receivableBalance),
  };
}
