import { purgeExpiredBackups } from "../backup";
import { env } from "../env";
import { getDueLoanInstallments, getLoansOverview } from "../loans/repo";
import { purgeExpiredPendingMovements } from "../pending";
import { purgeExpiredPendingRecurring } from "../recurring";
import { formatDateHuman, formatCOP, monthStart, timeInBogota, todayInBogota, toNumber, weekdayInBogota } from "../format";
import { mergeSettings } from "../defaults";
import {
  createTransaction,
  getAccounts,
  getCategories,
  getMonthlySnapshot,
  getRecurringRules,
  getTransactions,
  sendOnce,
} from "../repo";
import { shortId } from "../shortid";
import { bold, sendMessage } from "../telegram";
import type { AccountRow, CategoryRow, Frequency, RecurringRuleRow, UserRow } from "../types";

export interface JobResult {
  userId: number;
  actions: string[];
}

export function advanceDue(dateStr: string, frequency: Frequency, dayOfMonth: number | null): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  if (frequency === "weekly") return addDaysUTC(dateStr, 7);
  if (frequency === "biweekly") return addDaysUTC(dateStr, 14);
  if (frequency === "yearly") {
    const nextYear = y + 1;
    const daysInMonth = new Date(Date.UTC(nextYear, m, 0)).getUTCDate();
    return `${nextYear}-${String(m).padStart(2, "0")}-${String(Math.min(d, daysInMonth)).padStart(2, "0")}`;
  }
  // monthly
  const targetMonth = m === 12 ? 1 : m + 1;
  const targetYear = m === 12 ? y + 1 : y;
  const daysInTarget = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
  const day = Math.min(dayOfMonth ?? d, daysInTarget, 28);
  return `${targetYear}-${String(targetMonth).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function addDaysUTC(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function shiftTime(hhmm: string, deltaMinutes: number): string {
  const [h, m] = hhmm.split(":").map(Number);
  const total = ((h * 60 + m + deltaMinutes) % 1440 + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

function adjustTime(hhmm: string, deltaMinutes: number): string {
  const [h, m] = hhmm.split(":").map(Number);
  const total = Math.max(0, Math.min(23 * 60 + 59, h * 60 + m + deltaMinutes));
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

export { shiftTime, adjustTime };

function minutesOfDay(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return -1;
  return h * 60 + m;
}

/**
 * true si la hora actual (HH:mm, America/Bogota) ya alcanzó la hora configurada.
 * Evita depender de que el cron caiga en el minuto exacto: si la pasada se retrasa
 * o el horario no está alineado con el schedule, el aviso se envía en la primera
 * pasada posterior. sendOnce (dedupe por día) garantiza un solo envío.
 */
export function isTimeReached(current: string, target: string): boolean {
  const nowMin = minutesOfDay(current);
  const targetMin = minutesOfDay(target);
  if (nowMin < 0 || targetMin < 0) return false;
  return nowMin >= targetMin;
}

async function buildSummaryText(user: UserRow, monthDate: string): Promise<string> {
  const [snapshot, loans] = await Promise.all([
    getMonthlySnapshot(user.id, monthDate),
    getLoansOverview(user.id),
  ]);
  const lines = [
    `${bold("📊 Resumen de " + monthDate.slice(0, 7))}`,
    `Ingresos: ${bold(formatCOP(snapshot.income))}`,
    `Gastos: ${bold(formatCOP(snapshot.expense))}`,
    `Balance: ${bold(formatCOP(snapshot.net))}`,
    `Movimientos: ${snapshot.transactionCount}`,
  ];
  if (snapshot.byCategory.length) {
    lines.push("", bold("Por categoría (gastos)"));
    for (const c of snapshot.byCategory.slice(0, 6)) {
      lines.push(`• ${c.name}: ${formatCOP(c.amount)}`);
    }
  }
  if (loans.length) {
    lines.push("", bold("🏦 Préstamos activos"));
    let debt = 0;
    let receivable = 0;
    for (const item of loans.slice(0, 5)) {
      const balance = toNumber(item.loan.current_balance);
      if (item.loan.direction === "debt") debt += balance;
      else receivable += balance;
      const total = item.paidCount + item.remainingCount;
      lines.push(
        `• ${bold(item.loan.name)}: ${formatCOP(balance)} · faltan ${item.remainingCount}/${total} cuotas${item.nextDue ? ` · próx. ${formatDateHuman(item.nextDue)}` : ""}`,
      );
    }
    lines.push(`Deuda pendiente: ${bold(formatCOP(debt))} · Me deben: ${bold(formatCOP(receivable))}`);
  }
  return lines.join("\n");
}

async function processUser(user: UserRow, now: Date): Promise<JobResult> {
  const actions: string[] = [];
  const settings = mergeSettings(user.settings);
  // Cuentas web sin Telegram vinculado no tienen chat al que enviar avisos.
  if (!settings.notifications_enabled || user.chat_id <= 0) return { userId: user.id, actions };

  const date = todayInBogota(now);
  const time = timeInBogota(now);
  const weekday = weekdayInBogota(now);
  const month = monthStart(date);

  // 1. Recordatorio diario de registrar gastos
  if (settings.reminder_enabled && isTimeReached(time, settings.reminder_time)) {
    const todayTx = await getTransactions(user.id, { from: date, to: date });
    const text = todayTx.length === 0
      ? `👋 ${bold("Recordatorio del día")}\n¿Ya registraste lo que gastaste hoy?\n\nEjemplo: <code>café 3.500 nequi</code> o <code>pagué arriendo 1.200.000</code>`
      : `👋 ${bold("Recordatorio del día")}\nHoy llevas ${todayTx.length} movimiento(s). ¿Faltó anotar algún gasto?\n\nEjemplo: <code>taxi 18.000 efectivo</code>`;
    const sent = await sendOnce(user.id, "reminder", `reminder:${user.id}:${date}`, user.chat_id, text);
    if (sent) actions.push("recordatorio diario");
  }

  // 2. Resumen diario / semanal
  const summaryDue = settings.summary_frequency === "daily" || weekday === settings.summary_weekday;
  if (settings.summary_enabled && summaryDue && isTimeReached(time, settings.summary_time)) {
    const text = await buildSummaryText(user, date);
    const sent = await sendOnce(user.id, "summary", `summary:${user.id}:${date}`, user.chat_id, text);
    if (sent) actions.push("resumen");
  }

  // 3. Alertas de presupuesto por categoría y global
  const categories = await getCategories(user.id);
  const monthTx = await getTransactions(user.id, { from: month, to: date });
  const spentByCat = new Map<string, number>();
  let totalExpense = 0;
  for (const t of monthTx) {
    if (t.type !== "expense") continue;
    const amount = toNumber(t.amount);
    totalExpense += amount;
    const key = t.category_id || "none";
    spentByCat.set(key, (spentByCat.get(key) || 0) + amount);
  }
  for (const cat of categories) {
    const budget = toNumber(cat.budget_monthly);
    if (budget <= 0 || cat.kind !== "expense") continue;
    const spent = spentByCat.get(cat.id) || 0;
    const pct = Math.round((spent / budget) * 100);
    const tier = pct > 100 ? "over" : pct >= settings.budget_alert_pct ? "warn" : null;
    if (!tier) continue;
    const emoji = tier === "over" ? "🚨" : "⚠️";
    const text = `${emoji} ${bold("Presupuesto " + (tier === "over" ? "superado" : "cerca del límite"))}\n${cat.name}: ${formatCOP(spent)} de ${formatCOP(budget)} (${pct}%)`;
    const sent = await sendOnce(
      user.id,
      "budget",
      `budget:${user.id}:${cat.id}:${month}:${tier}`,
      user.chat_id,
      text,
    );
    if (sent) actions.push(`alerta presupuesto ${cat.name}`);
  }
  if (settings.global_budget > 0) {
    const pct = Math.round((totalExpense / settings.global_budget) * 100);
    const tier = pct > 100 ? "over" : pct >= settings.budget_alert_pct ? "warn" : null;
    if (tier) {
      const text = `${tier === "over" ? "🚨" : "⚠️"} ${bold("Presupuesto mensual " + (tier === "over" ? "superado" : "cerca del límite"))}\nGastado: ${formatCOP(totalExpense)} de ${formatCOP(settings.global_budget)} (${pct}%)`;
      const sent = await sendOnce(user.id, "budget_global", `budget:${user.id}:global:${month}:${tier}`, user.chat_id, text);
      if (sent) actions.push("alerta presupuesto global");
    }
  }

  // 4. Gastos recurrentes
  const rules = await getRecurringRules(user.id);
  const accounts = await getAccounts(user.id);
  for (const rule of rules) {
    if (rule.next_due > date || rule.pending_confirmation) continue;
    const cat = categories.find((c) => c.id === rule.category_id);
    const acc = accounts.find((a) => a.id === rule.account_id);

    if (rule.confirm_before_posting) {
      await sendOnce(
        user.id,
        "recurring_confirm",
        `rec:${rule.id}:${rule.next_due}`,
        user.chat_id,
        `🔁 ${bold("¿Registramos este pago recurrente?")}\n${rule.name} · ${formatCOP(rule.amount)}\n${acc?.name || "Cuenta"} · Vence ${formatDateHuman(rule.next_due)}`,
        {
          reply_markup: {
            inline_keyboard: [[
              { text: "✅ Sí, registrar", callback_data: `rec:yes:${shortId(rule.id)}:${rule.next_due}` },
              { text: "⏭️ Omitir este mes", callback_data: `rec:no:${shortId(rule.id)}:${rule.next_due}` },
            ]],
          },
        },
      );
      await dbUpdatePending(rule.id, true);
      actions.push(`confirmación recurrente ${rule.name}`);
    } else {
      await createTransaction(user.id, {
        accountId: rule.account_id,
        categoryId: rule.category_id,
        type: rule.type,
        amount: toNumber(rule.amount),
        description: rule.name,
        occurredOn: rule.next_due,
        source: "recurring",
        recurringId: rule.id,
      });
      const next = advanceDue(rule.next_due, rule.frequency, rule.day_of_month);
      await updateRuleAfterPosting(rule, next, date);
      await sendOnce(
        user.id,
        "recurring_posted",
        `recauto:${rule.id}:${rule.next_due}`,
        user.chat_id,
        `🔁 ${bold("Registro automático")}\n${rule.name} · ${formatCOP(rule.amount)} · ${cat?.name || ""}\nPróxima fecha: ${formatDateHuman(next)}`,
      );
      actions.push(`auto-registro recurrente ${rule.name}`);
    }
  }

  // 4b. Cuotas de préstamos pendientes (con confirmación por botón)
  const dueLoans = await getDueLoanInstallments(user.id, date);
  for (const { loan, installment } of dueLoans) {
    const sent = await sendOnce(
      user.id,
      "loan",
      `loan:${loan.id}:${installment.id}`,
      user.chat_id,
      [
        `🏦 ${bold("Cuota de préstamo")}`,
        `${bold(loan.name)} · cuota ${installment.number}/${loan.term_months}`,
        `${bold(formatCOP(installment.payment))} (interés ${formatCOP(installment.interest)} · capital ${formatCOP(installment.principal)})`,
        `Vence ${formatDateHuman(installment.due_date)} · saldo después ${formatCOP(installment.ending_balance)}`,
      ].join("\n"),
      {
        reply_markup: {
          inline_keyboard: [[
            { text: "✅ Registrar pago", callback_data: `loan:pay:${shortId(loan.id)}:${shortId(installment.id)}` },
          ]],
        },
      },
    );
    if (sent) actions.push(`aviso cuota préstamo ${loan.name}`);
  }

  // 5. Aviso de fecha de pago de tarjeta de crédito (2 días antes o el mismo día)
  const day = Number(date.slice(8, 10));
  for (const acc of accounts) {
    if (acc.type !== "credit" || !acc.due_day) continue;
    if (acc.due_day !== day && ((acc.due_day - day + 31) % 31) !== 2) continue;
    await sendOnce(
      user.id,
      "card_due",
      `card:${acc.id}:${date}`,
      user.chat_id,
      `💳 ${bold("Pago de tarjeta próximo")}\n${acc.name}: fecha límite ${acc.due_day} de cada mes.`,
    );
  }

  return { userId: user.id, actions };
}

async function dbUpdatePending(ruleId: string, pending: boolean): Promise<void> {
  const { db } = await import("../supabase");
  await db().from("recurring_rules").update({ pending_confirmation: pending }).eq("id", ruleId);
}

async function updateRuleAfterPosting(rule: RecurringRuleRow, nextDue: string, postedOn: string): Promise<void> {
  const { db } = await import("../supabase");
  await db()
    .from("recurring_rules")
    .update({ next_due: nextDue, last_posted_on: postedOn, pending_confirmation: false })
    .eq("id", rule.id);
}

/** Ejecuta todas las tareas programadas para todos los usuarios (llamado por /api/cron/run). */
export async function runJobs(now: Date = new Date(), onlyUserIds?: number[]): Promise<JobResult[]> {
  if (!env.isConfigured()) return [];
  // A las 24 horas se eliminan los backups de "Limpiar todo" ya vencidos;
  // también se limpian las aclaraciones de gasto/ingreso que expiraron.
  await Promise.all([purgeExpiredBackups(now), purgeExpiredPendingMovements(now), purgeExpiredPendingRecurring(now)]);
  const { db } = await import("../supabase");
  const { data: users, error } = await db().from("users").select("*");
  if (error) throw error;
  const rows = ((users || []) as UserRow[]).filter(
    (row) => !onlyUserIds || onlyUserIds.includes(Number(row.id)),
  );
  const results: JobResult[] = [];
  for (const row of rows) {
    try {
      results.push(await processUser({ ...row, settings: mergeSettings(row.settings) }, now));
    } catch (err) {
      console.error(`[jobs] Error con usuario ${row.id}:`, err);
    }
  }
  return results;
}

export type { AccountRow, CategoryRow };
