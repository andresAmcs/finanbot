export type LoanRateType = "EA" | "monthly";
export type LoanSolveMode = "payment" | "term" | "rate" | "principal";
export type ExtraStrategy = "term" | "payment";

export class LoanMathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LoanMathError";
  }
}

export interface ScheduleRow {
  number: number;
  openingBalance: number;
  interest: number;
  principal: number;
  payment: number;
  endingBalance: number;
}

export interface LoanCalcInput {
  mode: LoanSolveMode;
  principal?: number;
  ratePct?: number;
  rateType: LoanRateType;
  termMonths?: number;
  payment?: number;
}

export interface LoanCalculation {
  mode: LoanSolveMode;
  principal: number;
  monthlyRate: number;
  rateType: LoanRateType;
  ratePct: number;
  termMonths: number;
  payment: number;
  finalPayment: number;
  totalPaid: number;
  totalInterest: number;
  schedule: ScheduleRow[];
}

export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function round6(value: number): number {
  return Math.round((value + Number.EPSILON) * 1_000_000) / 1_000_000;
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

export function annualToMonthly(eaPct: number): number {
  return Math.pow(1 + eaPct / 100, 1 / 12) - 1;
}

export function monthlyToAnnual(monthlyRate: number): number {
  return (Math.pow(1 + monthlyRate, 12) - 1) * 100;
}

export function monthlyRateFromInput(ratePct: number, rateType: LoanRateType): number {
  return rateType === "EA" ? annualToMonthly(ratePct) : ratePct / 100;
}

export function displayRateFromMonthly(monthlyRate: number, rateType: LoanRateType): number {
  return rateType === "EA" ? monthlyToAnnual(monthlyRate) : monthlyRate * 100;
}

export function annuityPayment(principal: number, monthlyRate: number, termMonths: number): number {
  if (termMonths <= 0) throw new LoanMathError("El plazo debe ser de al menos 1 mes.");
  if (Math.abs(monthlyRate) < 1e-12) return principal / termMonths;
  return (principal * monthlyRate) / (1 - Math.pow(1 + monthlyRate, -termMonths));
}

export function presentValue(payment: number, monthlyRate: number, termMonths: number): number {
  if (Math.abs(monthlyRate) < 1e-12) return payment * termMonths;
  return (payment * (1 - Math.pow(1 + monthlyRate, -termMonths))) / monthlyRate;
}

function buildSchedule(
  principal: number,
  monthlyRate: number,
  termMonths: number,
  payment: number,
): ScheduleRow[] {
  const rows: ScheduleRow[] = [];
  let balance = round2(principal);
  const regularPayment = round2(payment);

  for (let number = 1; number <= termMonths; number++) {
    const openingBalance = balance;
    const interest = round2(openingBalance * monthlyRate);
    let rowPayment = number === termMonths ? round2(openingBalance + interest) : regularPayment;
    let principalPart = round2(rowPayment - interest);
    if (principalPart > openingBalance) principalPart = openingBalance;
    if (number === termMonths) {
      principalPart = openingBalance;
      rowPayment = round2(openingBalance + interest);
    }
    const endingBalance = round2(Math.max(0, openingBalance - principalPart));
    rows.push({
      number,
      openingBalance,
      interest,
      principal: principalPart,
      payment: rowPayment,
      endingBalance,
    });
    balance = endingBalance;
  }
  return rows;
}

function solveTermMonths(principal: number, monthlyRate: number, payment: number): number {
  let realTerm: number;
  if (Math.abs(monthlyRate) < 1e-12) {
    realTerm = principal / payment;
  } else {
    if (payment <= principal * monthlyRate + 1e-9) {
      throw new LoanMathError("La cuota no cubre los intereses del préstamo; aumenta la cuota o reduce el capital.");
    }
    realTerm = -Math.log(1 - (principal * monthlyRate) / payment) / Math.log(1 + monthlyRate);
  }
  if (!Number.isFinite(realTerm) || realTerm <= 0) {
    throw new LoanMathError("La cuota no permite calcular un plazo válido.");
  }
  const term = Math.ceil(realTerm - 1e-9);
  if (term > 600) {
    throw new LoanMathError("El plazo resultante es demasiado largo (más de 50 años).");
  }
  return Math.max(1, term);
}

function solveMonthlyRate(principal: number, payment: number, termMonths: number): number {
  if (payment * termMonths < principal - 0.01) {
    throw new LoanMathError("Las cuotas no alcanzan a cubrir el capital del préstamo.");
  }
  if (Math.abs(payment * termMonths - principal) < 0.01) return 0;

  const f = (rate: number) => annuityPayment(principal, rate, termMonths) - payment;
  let low = 0;
  let high = 1; // 100% mensual
  let guard = 0;
  while (f(high) < 0 && guard < 10) {
    high *= 2;
    guard++;
  }
  if (f(high) < 0) {
    throw new LoanMathError("No se pudo calcular la tasa con esos datos.");
  }
  for (let i = 0; i < 120; i++) {
    const mid = (low + high) / 2;
    if (f(mid) > 0) high = mid;
    else low = mid;
  }
  return (low + high) / 2;
}

function requirePositive(value: number | undefined, label: string): number {
  if (!Number.isFinite(value) || (value as number) <= 0) {
    throw new LoanMathError(`Ingresa ${label} mayor a 0.`);
  }
  return value as number;
}

function requireRate(value: number | undefined): number {
  if (!Number.isFinite(value) || (value as number) < 0) {
    throw new LoanMathError("Ingresa una tasa de interés válida (0 o mayor).");
  }
  return value as number;
}

function requireTerm(value: number | undefined): number {
  if (!Number.isFinite(value) || (value as number) < 1 || (value as number) > 600) {
    throw new LoanMathError("El plazo debe estar entre 1 y 600 meses.");
  }
  return Math.round(value as number);
}

export function calculateLoan(input: LoanCalcInput): LoanCalculation {
  const rateType = input.rateType;
  let principal: number;
  let monthlyRate: number;
  let termMonths: number;
  let payment: number;
  let ratePct: number;

  if (input.mode === "payment") {
    principal = round2(requirePositive(input.principal, "un capital"));
    termMonths = requireTerm(input.termMonths);
    ratePct = requireRate(input.ratePct);
    monthlyRate = monthlyRateFromInput(ratePct, rateType);
    payment = round2(annuityPayment(principal, monthlyRate, termMonths));
  } else if (input.mode === "principal") {
    payment = round2(requirePositive(input.payment, "una cuota"));
    termMonths = requireTerm(input.termMonths);
    ratePct = requireRate(input.ratePct);
    monthlyRate = monthlyRateFromInput(ratePct, rateType);
    const rawPrincipal = presentValue(payment, monthlyRate, termMonths);
    principal = Math.floor(rawPrincipal * 100) / 100;
    if (principal < 0.01) throw new LoanMathError("Los datos no permiten calcular un capital válido.");
    payment = round2(annuityPayment(principal, monthlyRate, termMonths));
  } else if (input.mode === "term") {
    principal = round2(requirePositive(input.principal, "un capital"));
    payment = round2(requirePositive(input.payment, "una cuota"));
    ratePct = requireRate(input.ratePct);
    monthlyRate = monthlyRateFromInput(ratePct, rateType);
    termMonths = solveTermMonths(principal, monthlyRate, payment);
  } else {
    principal = round2(requirePositive(input.principal, "un capital"));
    payment = round2(requirePositive(input.payment, "una cuota"));
    termMonths = requireTerm(input.termMonths);
    monthlyRate = solveMonthlyRate(principal, payment, termMonths);
    ratePct = displayRateFromMonthly(monthlyRate, rateType);
  }

  const schedule = buildSchedule(principal, monthlyRate, termMonths, payment);
  const firstPayment = schedule[0]?.payment ?? round2(payment);
  const finalPayment = schedule[schedule.length - 1]?.payment ?? firstPayment;
  const totalPaid = round2(schedule.reduce((sum, row) => sum + row.payment, 0));
  const totalInterest = round2(schedule.reduce((sum, row) => sum + row.interest, 0));

  return {
    mode: input.mode,
    principal,
    monthlyRate,
    rateType,
    ratePct: round6(ratePct),
    termMonths,
    payment: firstPayment,
    finalPayment,
    totalPaid,
    totalInterest,
    schedule,
  };
}

export interface ExtraRecalcInput {
  balance: number;
  monthlyRate: number;
  remainingPeriods: number;
  currentPayment: number;
  strategy: ExtraStrategy;
}

export interface ExtraRecalcResult {
  payment: number;
  termMonths: number;
  finalPayment: number;
  totalInterestRemaining: number;
  schedule: ScheduleRow[];
}

export function recalculateAfterExtra(input: ExtraRecalcInput): ExtraRecalcResult {
  const balance = round2(input.balance);
  if (balance < 0.01) throw new LoanMathError("El préstamo ya está pagado.");
  if (input.remainingPeriods < 1) throw new LoanMathError("No quedan cuotas pendientes.");

  let payment: number;
  let termMonths: number;
  if (input.strategy === "payment") {
    termMonths = input.remainingPeriods;
    payment = round2(annuityPayment(balance, input.monthlyRate, termMonths));
  } else {
    payment = round2(input.currentPayment);
    if (input.monthlyRate > 1e-12 && payment <= balance * input.monthlyRate + 1e-9) {
      throw new LoanMathError("La cuota actual no cubre los intereses del nuevo saldo; usa la opción de reducir cuota.");
    }
    termMonths = solveTermMonths(balance, input.monthlyRate, payment);
  }

  const schedule = buildSchedule(balance, input.monthlyRate, termMonths, payment);
  return {
    payment: schedule[0]?.payment ?? payment,
    termMonths,
    finalPayment: schedule[schedule.length - 1]?.payment ?? payment,
    totalInterestRemaining: round2(schedule.reduce((sum, row) => sum + row.interest, 0)),
    schedule,
  };
}

/** Suma meses a una fecha YYYY-MM-DD manteniendo el día (ajustado al último día del mes). */
export function addMonthsClamped(dateStr: string, months: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const targetYear = target.getUTCFullYear();
  const targetMonth = target.getUTCMonth();
  const daysInMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const day = Math.min(d, daysInMonth);
  return `${targetYear}-${pad2(targetMonth + 1)}-${pad2(day)}`;
}

export function parseRateType(value: string | null | undefined): LoanRateType {
  return value === "monthly" ? "monthly" : "EA";
}
