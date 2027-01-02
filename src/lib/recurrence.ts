import { todayInBogota } from "./format";
import type { Frequency } from "./types";

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function clampDay(day: number): number {
  return Math.min(28, Math.max(1, Math.round(day)));
}

/** Normaliza una lista de días del mes: enteros 1..28, únicos y ordenados. */
export function normalizeDaysOfMonth(days: Array<number | string> | number | string | null | undefined): number[] {
  let parts: Array<number | string>;
  if (Array.isArray(days)) parts = days;
  else if (typeof days === "string") parts = days.split(/[^\d]+/).filter(Boolean);
  else if (days == null) parts = [];
  else parts = [days];

  const parsed: number[] = [];
  for (const part of parts) {
    const pieces = typeof part === "string" ? part.split(/[^\d]+/).filter(Boolean) : [part];
    for (const piece of pieces) {
      const value = Number(String(piece).replace(/[^\d]/g, ""));
      if (Number.isFinite(value) && value >= 1) parsed.push(clampDay(value));
    }
  }
  return Array.from(new Set(parsed)).sort((a, b) => a - b);
}

/** Texto legible: [1] -> "1"; [1,15] -> "1 y 15"; [1,15,20] -> "1, 15 y 20". */
export function formatDaysOfMonth(days: number[] | null | undefined): string {
  const list = normalizeDaysOfMonth(days ?? []);
  if (!list.length) return "";
  if (list.length === 1) return String(list[0]);
  return `${list.slice(0, -1).join(", ")} y ${list[list.length - 1]}`;
}

/** Próxima fecha de pago para una regla (soporta uno o varios días al mes). */
export function nextDueForList(frequency: Frequency, days: number[], today: string): string {
  if (frequency === "weekly") return addDays(today, 7);
  if (frequency === "biweekly") return addDays(today, 14);
  if (frequency === "yearly") {
    const [y, m] = today.split("-").map(Number);
    const day = days[0] ?? Number(today.slice(8, 10));
    const daysInMonth = new Date(Date.UTC(y + 1, m, 0)).getUTCDate();
    return `${y + 1}-${pad2(m)}-${pad2(Math.min(day, daysInMonth))}`;
  }
  const [y, m, d] = today.split("-").map(Number);
  const monthDays = days.length ? days : [Math.min(28, Math.max(1, d))];
  const upcoming = monthDays.find((day) => day >= d);
  if (upcoming !== undefined) return `${y}-${pad2(m)}-${pad2(upcoming)}`;
  const nextMonth = m === 12 ? 1 : m + 1;
  const nextYear = m === 12 ? y + 1 : y;
  return `${nextYear}-${pad2(nextMonth)}-${pad2(monthDays[0])}`;
}

export function nextDueFor(
  frequency: Frequency,
  dayOfMonth: number | number[] | null | undefined,
  today: string = todayInBogota(),
): string {
  const days = normalizeDaysOfMonth(dayOfMonth ?? []);
  if (!days.length && frequency === "monthly") {
    return nextDueForList(frequency, [Number(today.slice(8, 10)) || 1], today);
  }
  return nextDueForList(frequency, days, today);
}

function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Avanza una regla recurrente a su siguiente vencimiento (soporta varios días al mes). */
export function advanceDueForRule(
  dateStr: string,
  frequency: Frequency,
  dayOfMonth: number | number[] | null | undefined,
): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  if (frequency === "weekly") return addDays(dateStr, 7);
  if (frequency === "biweekly") return addDays(dateStr, 14);
  if (frequency === "yearly") {
    const nextYear = y + 1;
    const daysInMonth = new Date(Date.UTC(nextYear, m, 0)).getUTCDate();
    return `${nextYear}-${pad2(m)}-${pad2(Math.min(d, daysInMonth))}`;
  }
  const days = normalizeDaysOfMonth(dayOfMonth ?? []);
  const monthDays = days.length ? days : [d];
  const nextInMonth = monthDays.find((day) => day > d);
  if (nextInMonth !== undefined) {
    return `${y}-${pad2(m)}-${pad2(nextInMonth)}`;
  }
  const targetMonth = m === 12 ? 1 : m + 1;
  const targetYear = m === 12 ? y + 1 : y;
  return `${targetYear}-${pad2(targetMonth)}-${pad2(monthDays[0])}`;
}
