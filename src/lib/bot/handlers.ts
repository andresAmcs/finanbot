import { answerFinanceQuestion, isFinanceQuestion } from "../ai/finance-chat";
import { mergeSettings } from "../defaults";
import { handleImportCallback, handleImportMedia, handleRecurringImportCallback } from "../imports/telegram";
import { env } from "../env";
import { formatCOP, formatDateHuman, todayInBogota, toNumber } from "../format";
import { advanceDue, runJobs } from "../jobs/run";
import { linkTelegramAccount } from "../link";
import { issueLoginCode } from "../login-codes";
import { getLoansOverview, payLoanInstallment } from "../loans/repo";
import { clearAuthAttempts, consumeAuthAttempt } from "../rate-limit";
import { parseNaturalLanguage } from "../parser";
import { matchKeyword } from "../parser/rules";
import { formatDaysOfMonth, normalizeDaysOfMonth } from "../recurrence";
import {
  cancelPendingMovement,
  claimPendingMovement,
  createPendingMovement,
  releasePendingMovement,
  type PendingMovement,
} from "../pending";
import { createPendingRecurring } from "../recurring";
import { detectRecurringIntent } from "../recurring-intent";
import {
  createTransaction,
  deleteTransaction,
  ensureTelegramUser,
  getAccounts,
  getCategories,
  getMonthlySnapshot,
  getRecurringRules,
  getTransactions,
  getUser,
  updateTransaction,
  updateUserSettings,
} from "../repo";
import { expandId, shortId } from "../shortid";
import { answerCallbackQuery, bold, editMessageText, sendMessage, type InlineButton, type TelegramUpdate } from "../telegram";
import type { AccountRow, CategoryRow, TransactionRow, UserRow, UserSettings } from "../types";
import { budgetKeyboard, mainMenu, reminderKeyboard, settingsMenu, summaryKeyboard, txActions } from "./keyboards";
import {
  handleLoanConvertPromptReply,
  handleRecurringLoanPick,
  isLoanConvertPrompt,
  sendRecurringPickerForLoan,
} from "./loans";
import {
  buildOnboardingView,
  handleOnboardingCallback,
  handleOnboardingPromptReply,
  handleRecurringDraftCallback,
  isOnboardingPrompt,
  recurringDraftPreviewText,
  sendConvertToRecurringPrompt,
} from "./onboarding";

const MONTHS_ES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

function prettyDate(dateStr: string): string {
  const [, m, d] = dateStr.split("-");
  return `${Number(d)} ${MONTHS_ES[Number(m) - 1]}`;
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === "object" && "message" in err) {
    return String((err as { message: unknown }).message);
  }
  return "error inesperado";
}

/**
 * Respuesta de una sección del menú: si viene de un botón, edita ese mismo mensaje
 * (chat más limpio); si viene de un comando, envía uno nuevo. Si Telegram rechaza la
 * edición (mensaje muy viejo, por ejemplo), cae a un mensaje nuevo.
 */
async function replyTo(
  chatId: number,
  text: string,
  keyboard: InlineButton[][],
  messageId?: number,
): Promise<void> {
  if (messageId) {
    try {
      await editMessageText(chatId, messageId, text, { reply_markup: { inline_keyboard: keyboard } });
      return;
    } catch (err) {
      if (/message is not modified/i.test(errorMessage(err))) return;
      console.warn("[menu] No se pudo editar el mensaje; se envía uno nuevo:", errorMessage(err));
    }
  }
  await sendMessage(chatId, text, { reply_markup: { inline_keyboard: keyboard } });
}

const WEEKDAYS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

type SettingsSection = "home" | "rem" | "sum" | "budget";

function settingsText(user: UserRow): string {
  const s = mergeSettings(user.settings);
  return [
    bold("⚙️ Ajustes"),
    `🔔 Recordatorio: ${s.reminder_enabled ? `activado · ${s.reminder_time}` : "desactivado"}`,
    `📊 Resumen: ${s.summary_enabled ? `${s.summary_frequency === "daily" ? "diario" : `semanal (${WEEKDAYS[s.summary_weekday]})`} · ${s.summary_time}` : "desactivado"}`,
    `🎯 Presupuesto: alerta ${s.budget_alert_pct}% · global ${s.global_budget > 0 ? formatCOP(s.global_budget) : "sin límite"}`,
    `🤖 IA: ${s.llm_enabled ? "activada" : "desactivada"}`,
    `${s.notifications_enabled ? "🔔" : "🔕"} Avisos: ${s.notifications_enabled ? "activos" : "en pausa"}`,
  ].join("\n");
}

/** Texto y botonera de Ajustes: portada o submenú de edición de cada sección. */
function settingsView(user: UserRow, section: SettingsSection): { text: string; keyboard: InlineButton[][] } {
  const s = mergeSettings(user.settings);
  if (section === "rem") {
    return {
      text: [
        bold("🔔 Recordatorio diario"),
        `Estado: ${s.reminder_enabled ? "activado" : "desactivado"}`,
        `Hora: ${s.reminder_time}`,
        "",
        "Te recuerda registrar los gastos del día (hora de Bogotá).",
      ].join("\n"),
      keyboard: reminderKeyboard(s.reminder_enabled),
    };
  }
  if (section === "sum") {
    return {
      text: [
        bold("📊 Resumen"),
        `Estado: ${s.summary_enabled ? "activado" : "desactivado"}`,
        `Frecuencia: ${s.summary_frequency === "daily" ? "diario" : "semanal"}`,
        ...(s.summary_frequency === "weekly" ? [`Día: ${WEEKDAYS[s.summary_weekday]}`] : []),
        `Hora: ${s.summary_time}`,
      ].join("\n"),
      keyboard: summaryKeyboard(s.summary_enabled, s.summary_frequency, s.summary_weekday),
    };
  }
  if (section === "budget") {
    return {
      text: [
        bold("🎯 Presupuesto"),
        `Alerta: al ${s.budget_alert_pct}% (⚠️ cerca del límite · 🚨 si se supera)`,
        `Global mensual: ${s.global_budget > 0 ? formatCOP(s.global_budget) : "sin límite"}`,
        "",
        "Los presupuestos por categoría se editan en la app web → Presupuestos.",
      ].join("\n"),
      keyboard: budgetKeyboard(),
    };
  }
  return {
    text: settingsText(user),
    keyboard: settingsMenu(s.llm_enabled, s.notifications_enabled),
  };
}

// --- Edición de valores escribiéndolos como respuesta a un mensaje del bot ---

type EditField = "reminder_time" | "summary_time" | "budget_alert_pct" | "global_budget";

const EDIT_PROMPTS: Record<EditField, { text: string; placeholder: string; section: SettingsSection }> = {
  reminder_time: {
    text: "✏️ Hora del recordatorio\nEscribe la hora en formato HH:MM (ej. 20:30):",
    placeholder: "20:30",
    section: "rem",
  },
  summary_time: {
    text: "✏️ Hora del resumen\nEscribe la hora en formato HH:MM (ej. 21:00):",
    placeholder: "21:00",
    section: "sum",
  },
  budget_alert_pct: {
    text: "✏️ Alerta de presupuesto\nEscribe el porcentaje de alerta (10 a 200, ej. 80):",
    placeholder: "80",
    section: "budget",
  },
  global_budget: {
    text: "✏️ Presupuesto global\nEscribe el monto mensual en pesos (ej. 2.000.000) o 0 para sin límite:",
    placeholder: "2.000.000",
    section: "budget",
  },
};

function detectPromptField(replyText: string): EditField | null {
  const normalized = replyText.trim();
  for (const [field, prompt] of Object.entries(EDIT_PROMPTS) as Array<[EditField, { text: string }]>) {
    if (prompt.text === normalized) return field;
  }
  return null;
}

async function sendEditPrompt(chatId: number, field: EditField): Promise<void> {
  const prompt = EDIT_PROMPTS[field];
  await sendMessage(chatId, prompt.text, {
    reply_markup: {
      force_reply: true,
      input_field_placeholder: prompt.placeholder,
      selective: true,
    },
  });
}

function parseTimeInput(raw: string): string | null {
  const value = raw.trim().replace(".", ":");
  const match = /^([01]?\d|2[0-3])(?::([0-5]\d))?$/.exec(value);
  if (!match) return null;
  return `${match[1].padStart(2, "0")}:${match[2] ?? "00"}`;
}

function parsePercentInput(raw: string): number | null {
  const match = /^(\d{1,3})\s*%?$/.exec(raw.trim());
  if (!match) return null;
  const value = Number(match[1]);
  return value >= 10 && value <= 200 ? value : null;
}

function parseBudgetInput(raw: string): number | null {
  const cleaned = raw.trim().toLowerCase();
  if (["0", "sin limite", "sin límite", "ninguno"].includes(cleaned)) return 0;
  const digits = cleaned.replace(/[^\d]/g, "");
  if (!digits) return null;
  const value = Number(digits);
  return Number.isFinite(value) && value >= 0 && value <= 1_000_000_000_000 ? value : null;
}

async function handlePromptReply(
  user: UserRow,
  chatId: number,
  field: EditField,
  raw: string,
  promptMessageId: number,
): Promise<void> {
  let patch: Partial<UserSettings> | null = null;
  switch (field) {
    case "reminder_time": {
      const time = parseTimeInput(raw);
      if (time) patch = { reminder_time: time };
      break;
    }
    case "summary_time": {
      const time = parseTimeInput(raw);
      if (time) patch = { summary_time: time };
      break;
    }
    case "budget_alert_pct": {
      const pct = parsePercentInput(raw);
      if (pct !== null) patch = { budget_alert_pct: pct };
      break;
    }
    case "global_budget": {
      const budget = parseBudgetInput(raw);
      if (budget !== null) patch = { global_budget: budget };
      break;
    }
  }

  if (!patch) {
    await sendMessage(chatId, "❌ Valor inválido. Inténtalo de nuevo con el formato indicado.");
    await sendEditPrompt(chatId, field);
    return;
  }

  try {
    const updated = await updateUserSettings(user.id, patch);
    const view = settingsView(updated, EDIT_PROMPTS[field].section);
    await replyTo(chatId, view.text, view.keyboard, promptMessageId);
  } catch (err) {
    console.error("[ajustes] No se pudo guardar:", err);
    await sendMessage(chatId, "No pude guardar el cambio en este momento. Inténtalo de nuevo en un rato.");
  }
}

async function confirmationText(tx: TransactionRow, accounts: AccountRow[], categories: CategoryRow[]): Promise<string> {
  const acc = accounts.find((a) => a.id === tx.account_id);
  const toAcc = accounts.find((a) => a.id === tx.to_account_id);
  const cat = categories.find((c) => c.id === tx.category_id);
  const verb = tx.type === "income" ? "Ingreso" : tx.type === "transfer" ? "Transferencia" : "Gasto";
  const lines = [
    `✅ ${bold(verb + " registrado")}`,
    `${bold(tx.description)} · ${cat?.name || (tx.type === "transfer" ? "entre cuentas" : "Sin categoría")}`,
    `${bold(formatCOP(tx.amount))} · ${acc?.name || "Cuenta"}${toAcc ? ` → ${toAcc.name}` : ""} · ${prettyDate(tx.occurred_on)}`,
  ];
  if (acc) lines.push(`Saldo ${acc.name}: ${formatCOP(acc.balance)}`);
  return lines.join("\n");
}

/** Reconstruye el texto de confirmación tras editar categoría o cuenta. */
async function refreshConfirmation(
  chatId: number,
  messageId: number,
  tx: TransactionRow,
  note?: string,
): Promise<void> {
  const [accounts, categories] = await Promise.all([getAccounts(tx.user_id), getCategories(tx.user_id)]);
  const text = (await confirmationText(tx, accounts, categories)) + (note ? `\n\n${note}` : "");
  await editMessageText(chatId, messageId, text, {
    reply_markup: { inline_keyboard: txActions(shortId(tx.id)) },
  });
}

function loansSummaryLines(overviews: Array<{
  loan: { name: string; direction: string; current_balance: number | string };
  paidCount: number;
  remainingCount: number;
  nextDue: string | null;
  totalInterestRemaining: number;
}>): string[] {
  if (!overviews.length) return [];
  const lines = ["", bold("🏦 Préstamos activos")];
  let debt = 0;
  let receivable = 0;
  for (const item of overviews.slice(0, 5)) {
    const balance = toNumber(item.loan.current_balance);
    if (item.loan.direction === "debt") debt += balance;
    else receivable += balance;
    const total = item.paidCount + item.remainingCount;
    lines.push(
      `• ${bold(item.loan.name)} (${item.loan.direction === "debt" ? "deuda" : "me deben"}): ${formatCOP(balance)} · faltan ${item.remainingCount}/${total} cuotas${item.nextDue ? ` · próx. ${formatDateHuman(item.nextDue)}` : ""}`,
    );
  }
  lines.push(`Deuda pendiente: ${bold(formatCOP(debt))} · Me deben: ${bold(formatCOP(receivable))}`);
  return lines;
}

async function showSummary(user: UserRow, chatId: number, monthDate: string, messageId?: number): Promise<void> {
  const [snapshot, categories, loans] = await Promise.all([
    getMonthlySnapshot(user.id, monthDate),
    getCategories(user.id),
    getLoansOverview(user.id),
  ]);
  const s = mergeSettings(user.settings);
  const lines = [
    bold(`📊 Resumen ${monthDate.slice(0, 7)}`),
    `Ingresos: ${bold(formatCOP(snapshot.income))}`,
    `Gastos: ${bold(formatCOP(snapshot.expense))}`,
    `Balance: ${bold(formatCOP(snapshot.net))}`,
    `Movimientos: ${snapshot.transactionCount}`,
  ];
  if (snapshot.byCategory.length) {
    lines.push("", bold("Gastos por categoría"));
    for (const c of snapshot.byCategory.slice(0, 8)) {
      const budgetText = c.budget > 0 ? ` (presupuesto ${formatCOP(c.budget)})` : "";
      lines.push(`• ${c.name}: ${formatCOP(c.amount)}${budgetText}`);
    }
  }
  if (s.global_budget > 0) {
    const pct = Math.round((snapshot.expense / s.global_budget) * 100);
    lines.push("", `Presupuesto global: ${pct}% de ${formatCOP(s.global_budget)}`);
  }
  lines.push(...loansSummaryLines(loans));
  await replyTo(chatId, lines.join("\n"), mainMenu(), messageId);
}

async function showLoans(user: UserRow, chatId: number, messageId?: number): Promise<void> {
  const loans = await getLoansOverview(user.id);
  const lines = [bold("🏦 Préstamos")];
  if (!loans.length) {
    lines.push("", "No tienes préstamos activos. Puedes simular o crear un préstamo desde la web.");
  } else {
    lines.push(...loansSummaryLines(loans).slice(1));
  }
  const keyboard: InlineButton[][] = [];
  const webUrl = env.appUrl() ? `${env.appUrl()}/prestamos` : "";
  if (webUrl) keyboard.push([{ text: "📱 Abrir préstamos en la web", url: webUrl }]);
  keyboard.push([{ text: "🔄 Actualizar", callback_data: "menu:prestamos" }]);
  keyboard.push(...mainMenu());
  await replyTo(chatId, lines.join("\n"), keyboard, messageId);
}

async function showAccounts(user: UserRow, chatId: number, messageId?: number): Promise<void> {
  const accounts = await getAccounts(user.id);
  const lines = [bold("💳 Cuentas y saldos")];
  for (const a of accounts) {
    const extra = a.type === "credit" && a.credit_limit
      ? ` · cupo ${formatCOP(a.credit_limit)}, disponible ${formatCOP(toNumber(a.credit_limit) + toNumber(a.balance))}`
      : "";
    lines.push(`• ${a.name}: ${bold(formatCOP(a.balance))}${extra}`);
  }
  await replyTo(chatId, lines.join("\n"), mainMenu(), messageId);
}

async function showBudgets(user: UserRow, chatId: number, messageId?: number): Promise<void> {
  const s = mergeSettings(user.settings);
  const categories = await getCategories(user.id);
  const from = `${todayInBogota().slice(0, 7)}-01`;
  const txs = await getTransactions(user.id, { from });
  const spent = new Map<string, number>();
  for (const t of txs) {
    if (t.type === "expense" && t.category_id) {
      spent.set(t.category_id, (spent.get(t.category_id) || 0) + toNumber(t.amount));
    }
  }
  const budgeted = categories.filter((c) => c.kind === "expense" && toNumber(c.budget_monthly) > 0);
  const lines = [bold("🎯 Presupuestos del mes")];
  if (budgeted.length === 0) {
    lines.push("Aún no hay presupuestos por categoría. Puedes definirlos en la app web → Presupuestos.");
  } else {
    for (const c of budgeted) {
      const used = spent.get(c.id) || 0;
      const budget = toNumber(c.budget_monthly);
      const pct = Math.round((used / budget) * 100);
      const icon = pct > 100 ? "🚨" : pct >= s.budget_alert_pct ? "⚠️" : "✅";
      lines.push(`${icon} ${c.name}: ${formatCOP(used)} / ${formatCOP(budget)} (${pct}%)`);
    }
  }
  if (s.global_budget > 0) {
    const total = txs.filter((t) => t.type === "expense").reduce((sum, t) => sum + toNumber(t.amount), 0);
    lines.push("", `Global: ${formatCOP(total)} / ${formatCOP(s.global_budget)}`);
  }
  await replyTo(chatId, lines.join("\n"), mainMenu(), messageId);
}

async function showRecurring(user: UserRow, chatId: number, onlyPending = false, messageId?: number): Promise<void> {
  const rules = (await getRecurringRules(user.id)).filter((r) => !onlyPending || r.pending_confirmation);
  const accounts = await getAccounts(user.id);
  const lines = [bold(onlyPending ? "⏳ Confirmaciones pendientes" : "🔁 Gastos e ingresos recurrentes")];
  if (rules.length === 0) {
    lines.push(onlyPending ? "No tienes confirmaciones pendientes." : "No hay reglas recurrentes. Créalas en la app web → Recurrentes.");
  } else {
    for (const r of rules) {
      const acc = accounts.find((a) => a.id === r.account_id);
      let schedule: string = r.frequency;
      if (r.frequency === "monthly") {
        const days = normalizeDaysOfMonth(
          r.days_of_month && r.days_of_month.length ? r.days_of_month : r.day_of_month ? [r.day_of_month] : [],
        );
        if (days.length > 1) schedule = `mensual · días ${formatDaysOfMonth(days)}`;
        else if (days.length === 1) schedule = `mensual · día ${days[0]}`;
      }
      lines.push(
        `• ${r.name}: ${formatCOP(r.amount)} · ${schedule} · próx. ${formatDateHuman(r.next_due)} · ${acc?.name || ""}${r.pending_confirmation ? " ⏳" : ""}`,
      );
    }
  }
  const pendingButtons = rules
    .filter((r) => r.pending_confirmation)
    .map((r) => [
      { text: `✅ ${r.name}`, callback_data: `rec:yes:${shortId(r.id)}:${r.next_due}` },
      { text: `⏭️ Omitir`, callback_data: `rec:no:${shortId(r.id)}:${r.next_due}` },
    ]);
  const rows: InlineButton[][] = [...pendingButtons];
  if (!onlyPending && rules.length > 0) {
    rows.push([{ text: "🏦 Convertir recurrente en préstamo", callback_data: "rec:toploan" }]);
  }
  rows.push(...mainMenu());
  await replyTo(chatId, lines.join("\n"), rows, messageId);
}

async function sendLoginCode(user: UserRow, chatId: number, messageId?: number): Promise<void> {
  const code = await issueLoginCode(user.id, chatId);
  const loginUrl = env.appUrl() ? `${env.appUrl()}/login` : "la app web";
  await replyTo(
    chatId,
    [
      bold("🔐 Tu código para la web"),
      `<code>${code}</code>`,
      "",
      `Válido 10 min y un solo uso. Entra en ${loginUrl}`,
    ].join("\n"),
    mainMenu(),
    messageId,
  );
}

async function handleSection(user: UserRow, chatId: number, section: string, messageId?: number): Promise<void> {
  switch (section) {
    case "login":
      return sendLoginCode(user, chatId, messageId);
    case "resumen":
      return showSummary(user, chatId, todayInBogota(), messageId);
    case "cuentas":
      return showAccounts(user, chatId, messageId);
    case "presupuestos":
      return showBudgets(user, chatId, messageId);
    case "recurrentes":
      return showRecurring(user, chatId, false, messageId);
    case "pendientes":
      return showRecurring(user, chatId, true, messageId);
    case "prestamos":
      return showLoans(user, chatId, messageId);
    case "ajustes": {
      const view = settingsView(user, "home");
      return replyTo(chatId, view.text, view.keyboard, messageId);
    }
    case "ayuda":
      return replyTo(
        chatId,
        [
          bold("❓ Ayuda"),
          "Registra movimientos en lenguaje natural:",
          "• <code>café 3.500 nequi</code>",
          "• <code>pagué arriendo 1.200.000 ayer débito</code>",
          "• <code>recibí nómina 4.200.000</code>",
          "• <code>transferí 50.000 de efectivo a nequi</code>",
          "",
          "Preguntas con IA (actívala en ⚙️ Ajustes → 🤖 IA):",
          "• <code>¿en qué gasté más este mes?</code>",
          "• <code>¿cómo voy con mi presupuesto?</code>",
          "",
          "Importar con IA: envíame una <b>nota de voz</b>, una <b>foto</b> de tu cuaderno o un archivo <b>Excel (.xlsx)/CSV</b>. Te muestro lo extraído y tú confirmas antes de guardar.",
          "Para guardarlos como <b>recurrentes</b>, escribe en el pie de foto/mensaje palabras como \"recurrentes\" o \"cada mes\" y tus instrucciones (ej. \"ignora las fechas del cuadro\"). También puedes tocar <b>Guardar como recurrentes</b> en la vista previa.",
          "",
          "Comandos: /resumen · /cuentas · /presupuestos · /recurrentes · /prestamos · /ajustes · /login",
          "",
          "Si no es claro si es gasto o ingreso, te pregunto con botones antes de registrar.",
          "Tras registrar puedes cambiar la categoría o la cuenta, o deshacer con los botones.",
          "¿Cuenta web? /login para entrar o /vincular CÓDIGO para unir este chat.",
        ].join("\n"),
        mainMenu(),
        messageId,
      );
  }
}

async function handleCommand(
  user: UserRow,
  chatId: number,
  cmd: string,
  arg: string,
  messageId: number,
): Promise<void> {
  switch (cmd) {
    case "start": {
      const view = await buildOnboardingView(user.id);
      if (!view.state.allDone && !view.state.dismissed) {
        await sendMessage(chatId, `¡Hola, ${user.first_name}! 👋\n\n${view.text}`, {
          reply_markup: { inline_keyboard: view.keyboard },
        });
      } else {
        await sendMessage(
          chatId,
          `¡Hola, ${user.first_name}! 👋\n\nRegistra un gasto escribiendo, por ejemplo:\n<code>café 3.500 nequi</code>\n\nUsa los botones o /ayuda para ver las opciones.`,
          { reply_markup: { inline_keyboard: mainMenu() } },
        );
      }
      return;
    }
    case "ayuda":
    case "help":
      return handleSection(user, chatId, "ayuda");
    case "resumen": {
      const month = /^\d{4}-\d{2}$/.test(arg) ? arg : todayInBogota().slice(0, 7);
      return showSummary(user, chatId, month);
    }
    case "cuentas":
      return showAccounts(user, chatId);
    case "presupuestos":
      return showBudgets(user, chatId);
    case "recurrentes":
      return showRecurring(user, chatId);
    case "pendientes":
      return showRecurring(user, chatId, true);
    case "prestamos":
      return showLoans(user, chatId);
    case "ajustes":
      return handleSection(user, chatId, "ajustes");
    case "deshacer": {
      const { data, error } = await (await import("../supabase")).db()
        .from("transactions")
        .select("*")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      if (!data) {
        await sendMessage(chatId, "No hay movimientos para deshacer.");
        return;
      }
      await deleteTransaction(user.id, (data as TransactionRow).id);
      await sendMessage(chatId, `↩️ Deshice <b>${(data as TransactionRow).description}</b> (${formatCOP((data as TransactionRow).amount)}).`);
      return;
    }
    case "login":
      return sendLoginCode(user, chatId);
    case "vincular": {
      try {
        const limitKey = `vincular:${chatId}`;
        if (!(await consumeAuthAttempt(limitKey, 10))) {
          await sendMessage(chatId, "Demasiados intentos de vinculación. Inténtalo de nuevo en unos minutos.");
          return;
        }
        const code = arg.replace(/\D/g, "");
        if (!/^\d{6}$/.test(code)) {
          await sendMessage(
            chatId,
            "Para unir este chat con tu cuenta web, entra con <b>correo y contraseña</b>, abre <b>Ajustes → Vincular Telegram</b>, genera un código y envíame:\n<code>/vincular 123456</code>",
          );
          return;
        }
        const result = await linkTelegramAccount(code, user.id, chatId, user.username);
        if (result === "invalid_code") {
          await sendMessage(
            chatId,
            "Ese código no es válido, ya se usó o expiró. Genera uno nuevo en <b>Ajustes → Vincular Telegram</b>.",
          );
          return;
        }
        if (result === "same_account") {
          await sendMessage(
            chatId,
            "Ese código se generó desde una sesión de Telegram, no desde tu cuenta de correo. Cierra sesión en la web, entra con <b>correo y contraseña</b> y genera un código nuevo en <b>Ajustes → Vincular Telegram</b>.",
          );
          return;
        }
        await clearAuthAttempts(limitKey);
        await sendMessage(
          chatId,
          "✅ ¡Telegram vinculado a tu cuenta web! Ya verás aquí los movimientos del portal y podrás usar <code>/login</code> para entrar.",
          { reply_markup: { inline_keyboard: mainMenu() } },
        );
      } catch (err) {
        console.error("[vincular]", err);
        await sendMessage(chatId, "No pude vincular la cuenta en este momento. Inténtalo de nuevo en un rato.").catch((sendErr) => {
          console.error("[vincular] No se pudo avisar al usuario", sendErr);
        });
      }
      return;
    }
    case "probar": {
      const results = await runJobs();
      const actions = results.flatMap((r) => r.actions);
      await sendMessage(chatId, actions.length
        ? `🔔 Tareas ejecutadas:\n${actions.map((a) => "• " + a).join("\n")}`
        : "🔔 Tareas ejecutadas: no había avisos pendientes para esta hora.");
      return;
    }
    default:
      await sendMessage(chatId, "No reconozco ese comando. Envía /ayuda para ver las opciones.", {
        reply_markup: { inline_keyboard: mainMenu() },
      });
  }
}

async function handleNaturalText(user: UserRow, chatId: number, text: string): Promise<void> {
  // Preguntas libres sobre finanzas -> asistente Gemini (no se intentan registrar como gasto).
  if (isFinanceQuestion(text)) {
    await answerFinanceQuestion(user, chatId, text);
    return;
  }

  const [accounts, categories] = await Promise.all([getAccounts(user.id), getCategories(user.id)]);

  // Frases con intención recurrente: "arriendo 1.200.000 cada mes el día 5".
  const intent = detectRecurringIntent(text, accounts, categories, todayInBogota());
  if (intent) {
    try {
      const draft = await createPendingRecurring({
        userId: user.id,
        name: intent.name,
        type: intent.type,
        amount: intent.amount,
        account_id: intent.accountId,
        category_id: intent.categoryId,
        frequency: intent.frequency,
        day_of_month: intent.dayOfMonth,
        next_due: intent.nextDue,
        confirm_before_posting: true,
      });
      const token = shortId(draft.id);
      await sendMessage(chatId, recurringDraftPreviewText(intent), {
        reply_markup: {
          inline_keyboard: [
            [
              { text: "✅ Crear recurrente", callback_data: `recnl:yes:${token}` },
              { text: "❌ Cancelar", callback_data: `recnl:no:${token}` },
            ],
          ],
        },
      });
      return;
    } catch (err) {
      // Si falla el borrador (p. ej. falta migración 008), seguir con el registro normal.
      console.error("[recurring-intent] No se pudo guardar el borrador:", err);
    }
  }

  const parsed = await parseNaturalLanguage(text, {
    accounts,
    categories,
    llmEnabled: user.settings.llm_enabled,
  });

  if (parsed.amount <= 0) {
    await sendMessage(
      chatId,
      "No encontré un monto en tu mensaje 🤔\nPrueba con: <code>café 3.500 nequi</code> o <code>pagué taxi 18.000 efectivo</code>",
      { reply_markup: { inline_keyboard: mainMenu() } },
    );
    return;
  }

  if (parsed.type === "transfer" && !parsed.toAccountId) {
    await sendMessage(
      chatId,
      "Para una transferencia indica la cuenta destino, por ejemplo:\n<code>transferí 50.000 de efectivo a nequi</code>",
    );
    return;
  }

  // Sin señal clara de gasto/ingreso: preguntar antes de registrar (no adivinar).
  if (parsed.typeUncertain && parsed.type !== "transfer") {
    try {
      const pending = await createPendingMovement({
        userId: user.id,
        chatId,
        amount: parsed.amount,
        description: parsed.description,
        occurredOn: parsed.occurredOn,
        accountId: parsed.accountId || null,
        rawMessage: text,
      });
      const token = shortId(pending.id);
      await sendMessage(
        chatId,
        [
          "🤔 No estoy seguro si esto es un gasto o un ingreso:",
          "",
          `${bold(parsed.description)} · ${bold(formatCOP(parsed.amount))}`,
          `Fecha: ${formatDateHuman(parsed.occurredOn)}`,
          "",
          "¿Qué es?",
        ].join("\n"),
        {
          reply_markup: {
            inline_keyboard: [
              [
                { text: "💸 Es un gasto", callback_data: `clarify:expense:${token}` },
                { text: "💰 Es un ingreso", callback_data: `clarify:income:${token}` },
              ],
              [{ text: "Cancelar", callback_data: `clarify:cancel:${token}` }],
            ],
          },
        },
      );
    } catch (err) {
      console.error("[clarify] No se pudo guardar el pendiente:", err);
      await sendMessage(chatId, "🤔 Necesito confirmar si es gasto o ingreso, pero no pude guardar la pregunta. Inténtalo de nuevo en un momento.");
    }
    return;
  }

  const tx = await createTransaction(user.id, {
    accountId: parsed.accountId,
    toAccountId: parsed.toAccountId,
    categoryId: parsed.categoryId || null,
    type: parsed.type,
    amount: parsed.amount,
    description: parsed.description,
    occurredOn: parsed.occurredOn,
    source: "telegram",
    rawMessage: text,
  });

  const note = parsed.needsReview
    ? "⚠️ No estuve seguro de la categoría; ajústala aquí 👇"
    : undefined;
  await sendNewConfirmation(chatId, tx, note);
}

/** Mensaje inicial de confirmación (con botones de edición). */
async function sendNewConfirmation(chatId: number, tx: TransactionRow, note?: string): Promise<void> {
  const [accounts, categories] = await Promise.all([getAccounts(tx.user_id), getCategories(tx.user_id)]);
  const text = (await confirmationText(tx, accounts, categories)) + (note ? `\n\n${note}` : "");
  await sendMessage(chatId, text, {
    reply_markup: { inline_keyboard: txActions(shortId(tx.id)) },
  });
}

async function handleCallback(
  userId: number,
  chatId: number,
  messageId: number,
  callbackQueryId: string,
  data: string,
): Promise<void> {
  const user = await getUser(userId);
  if (!user) return;
  const parts = data.split(":");

  if (parts[0] === "menu") {
    await answerCallbackQuery(callbackQueryId, "");
    return handleSection(user, chatId, parts[1], messageId);
  }

  if (parts[0] === "onb") {
    return handleOnboardingCallback(user, chatId, messageId, callbackQueryId, parts);
  }

  if (parts[0] === "recnl" && (parts[1] === "yes" || parts[1] === "no")) {
    return handleRecurringDraftCallback(userId, chatId, messageId, callbackQueryId, parts[1], parts[2] || "");
  }

  // Pago de cuota de préstamo desde recordatorio.
  if (parts[0] === "loan" && parts[1] === "pay") {
    const loanId = expandId(parts[2] || "");
    const installmentId = expandId(parts[3] || "");
    if (!loanId || !installmentId) return answerCallbackQuery(callbackQueryId, "Enlace inválido");
    try {
      const result = await payLoanInstallment(userId, loanId, installmentId, "telegram");
      if (result.status === "ok") {
        await answerCallbackQuery(callbackQueryId, "Pago registrado");
        await editMessageText(
          chatId,
          messageId,
          [
            `✅ ${bold("Cuota registrada")}`,
            `Cuota ${result.installment_number ?? ""} · ${bold(formatCOP(result.payment ?? 0))}`,
            `Saldo pendiente: ${bold(formatCOP(result.current_balance ?? 0))}`,
            result.loan_status === "paid" ? "🎉 Préstamo pagado en su totalidad." : "",
          ]
            .filter(Boolean)
            .join("\n"),
        );
      } else if (result.status === "already_paid") {
        await answerCallbackQuery(callbackQueryId, "Esta cuota ya fue pagada");
      } else if (result.status === "loan_not_active") {
        await answerCallbackQuery(callbackQueryId, "Este préstamo ya no está activo");
      } else if (result.status === "not_next") {
        await answerCallbackQuery(callbackQueryId, "Primero registra la cuota anterior");
      } else {
        await answerCallbackQuery(callbackQueryId, "No encontré esa cuota");
      }
    } catch (err) {
      console.error("[loan/pay]", err);
      await answerCallbackQuery(callbackQueryId, "No se pudo registrar el pago");
    }
    return;
  }

  // Aclaración de tipo (gasto vs ingreso) para movimientos ambiguos.
  if (parts[0] === "clarify" && (parts[1] === "expense" || parts[1] === "income" || parts[1] === "cancel")) {
    const pendingId = expandId(parts[2] || "");
    if (!pendingId) return answerCallbackQuery(callbackQueryId, "Enlace inválido");

    if (parts[1] === "cancel") {
      try {
        const cancelled = await cancelPendingMovement(pendingId, userId);
        await answerCallbackQuery(callbackQueryId, cancelled ? "Cancelado" : "Ya fue procesada");
        if (cancelled) await editMessageText(chatId, messageId, "Movimiento descartado.");
      } catch (err) {
        console.error("[clarify/cancel]", err);
        await answerCallbackQuery(callbackQueryId, "No se pudo cancelar");
      }
      return;
    }

    let pending: PendingMovement | null;
    try {
      pending = await claimPendingMovement(pendingId, userId);
    } catch (err) {
      console.error("[clarify/claim]", err);
      await answerCallbackQuery(callbackQueryId, "No se pudo procesar la confirmación");
      return;
    }
    if (!pending) {
      return answerCallbackQuery(callbackQueryId, "Esta confirmación expiró o ya fue procesada");
    }

    const chosenType = parts[1] === "income" ? "income" : "expense";
    let tx: TransactionRow;
    try {
      const [accounts, categories] = await Promise.all([getAccounts(userId), getCategories(userId)]);
      const account = accounts.find((a) => a.id === pending.account_id) ?? accounts[0];
      if (!account) throw new Error("No hay cuentas configuradas");
      const matched = matchKeyword(pending.description, categories, chosenType).category;
      const category =
        matched ??
        categories.find((c) => c.kind === chosenType && c.name.startsWith("Otros")) ??
        categories.find((c) => c.kind === chosenType) ??
        null;
      tx = await createTransaction(userId, {
        accountId: account.id,
        categoryId: category?.id ?? null,
        type: chosenType,
        amount: toNumber(pending.amount),
        description: pending.description,
        occurredOn: pending.occurred_on,
        source: "telegram",
        rawMessage: pending.raw_message,
      });
    } catch (err) {
      console.error("[clarify/confirm]", err);
      await releasePendingMovement(pendingId, userId).catch(() => undefined);
      await answerCallbackQuery(callbackQueryId, "No se pudo registrar");
      await sendMessage(chatId, "No pude registrar el movimiento. Inténtalo de nuevo en un rato.").catch(() => undefined);
      return;
    }

    await answerCallbackQuery(callbackQueryId, chosenType === "income" ? "Registrado como ingreso" : "Registrado como gasto");
    try {
      const [freshAccounts, freshCategories] = await Promise.all([getAccounts(userId), getCategories(userId)]);
      const text = await confirmationText(tx, freshAccounts, freshCategories);
      await editMessageText(chatId, messageId, text, {
        reply_markup: { inline_keyboard: txActions(shortId(tx.id)) },
      });
    } catch (err) {
      console.error("[clarify/edit]", err);
      await sendNewConfirmation(chatId, tx).catch(() => undefined);
    }
    return;
  }

  // Confirmación / edición de movimientos
  if (parts[0] === "tx") {
    const txId = expandId(parts[2] || "");
    if (!txId) return answerCallbackQuery(callbackQueryId, "Enlace inválido");
    const { data: txRaw } = await (await import("../supabase")).db()
      .from("transactions").select("*").eq("id", txId).eq("user_id", userId).maybeSingle();
    if (!txRaw) return answerCallbackQuery(callbackQueryId, "El movimiento ya no existe");
    const tx = txRaw as TransactionRow;

    if (parts[1] === "undo") {
      await deleteTransaction(userId, txId);
      await answerCallbackQuery(callbackQueryId, "Movimiento eliminado");
      await editMessageText(chatId, messageId, `↩️ Movimiento eliminado: ${bold(tx.description)} · ${formatCOP(tx.amount)}`);
      return;
    }

    if (parts[1] === "recurring") {
      if (tx.type === "transfer") {
        return answerCallbackQuery(callbackQueryId, "Las transferencias no se pueden hacer recurrentes");
      }
      await answerCallbackQuery(callbackQueryId, "");
      await sendConvertToRecurringPrompt(chatId, tx);
      return;
    }

    if (parts[1] === "cat") {
      const categories = (await getCategories(userId)).filter((c) =>
        tx.type === "income" ? c.kind === "income" : c.kind === "expense",
      );
      const buttons = categories.map((c) => [{ text: c.name, callback_data: `tx:setcat:${parts[2]}:${shortId(c.id)}` }]);
      await answerCallbackQuery(callbackQueryId, "");
      await editMessageText(chatId, messageId, `✏️ Elige categoría para ${bold(tx.description)}:`, {
        reply_markup: { inline_keyboard: buttons },
      });
      return;
    }

    if (parts[1] === "setcat") {
      const catId = expandId(parts[3] || "");
      if (!catId) return answerCallbackQuery(callbackQueryId, "Categoría inválida");
      const updated = await updateTransaction(userId, txId, { category_id: catId });
      await answerCallbackQuery(callbackQueryId, "Categoría actualizada");
      await refreshConfirmation(chatId, messageId, updated);
      return;
    }

    if (parts[1] === "acc") {
      const accounts = await getAccounts(userId);
      const buttons = accounts.map((a) => [{ text: a.name, callback_data: `tx:setacc:${parts[2]}:${shortId(a.id)}` }]);
      await answerCallbackQuery(callbackQueryId, "");
      await editMessageText(chatId, messageId, `💳 Elige cuenta para ${bold(tx.description)}:`, {
        reply_markup: { inline_keyboard: buttons },
      });
      return;
    }

    if (parts[1] === "setacc") {
      const accId = expandId(parts[3] || "");
      if (!accId) return answerCallbackQuery(callbackQueryId, "Cuenta inválida");
      const updated = await updateTransaction(userId, txId, { account_id: accId });
      await answerCallbackQuery(callbackQueryId, "Cuenta actualizada");
      await refreshConfirmation(chatId, messageId, updated);
      return;
    }
  }

  // Importaciones pendientes: confirmar, cancelar o convertir a recurrentes.
  if (parts[0] === "import" && (parts[1] === "confirm" || parts[1] === "cancel" || parts[1] === "recurring")) {
    return handleImportCallback(userId, chatId, messageId, callbackQueryId, parts[1], parts[2] || "");
  }

  if (parts[0] === "rim" && (parts[1] === "confirm" || parts[1] === "cancel")) {
    return handleRecurringImportCallback(userId, chatId, messageId, callbackQueryId, parts[1], parts[2] || "");
  }

  if (parts[0] === "rec" && parts[1] === "toploan") {
    await answerCallbackQuery(callbackQueryId, "");
    return sendRecurringPickerForLoan(userId, chatId, messageId);
  }

  if (parts[0] === "rec" && parts[1] === "loanpick") {
    return handleRecurringLoanPick(userId, chatId, messageId, callbackQueryId, parts[2] || "");
  }

  // Confirmación de recurrentes: reclamamos la regla de forma atómica para que
  // un doble tap simultáneo no registre el mismo movimiento dos veces.
  if (parts[0] === "rec" && (parts[1] === "yes" || parts[1] === "no")) {
    const ruleId = expandId(parts[2] || "");
    const due = parts[3] || "";
    if (!ruleId) return answerCallbackQuery(callbackQueryId, "Enlace inválido");
    const { db } = await import("../supabase");
    const { data: ruleRaw } = await db().from("recurring_rules")
      .select("*")
      .eq("id", ruleId)
      .eq("user_id", userId)
      .eq("pending_confirmation", true)
      .maybeSingle();
    if (!ruleRaw) return answerCallbackQuery(callbackQueryId, "Ya fue procesada");
    const rule = ruleRaw as import("../types").RecurringRuleRow;

    const nextDue = advanceDue(
      rule.next_due,
      rule.frequency,
      rule.frequency === "monthly" && rule.days_of_month?.length ? rule.days_of_month : rule.day_of_month,
    );
    // Solo una de dos pulsaciones simultáneas logra cambiar pending_confirmation a false.
    const { data: claimed } = await db().from("recurring_rules")
      .update({
        pending_confirmation: false,
        next_due: nextDue,
        ...(parts[1] === "yes" ? { last_posted_on: due } : {}),
      })
      .eq("id", rule.id)
      .eq("pending_confirmation", true)
      .select("id")
      .maybeSingle();
    if (!claimed) return answerCallbackQuery(callbackQueryId, "Ya fue procesada");

    if (parts[1] === "yes") {
      try {
        await createTransaction(userId, {
          accountId: rule.account_id,
          categoryId: rule.category_id,
          type: rule.type,
          amount: toNumber(rule.amount),
          description: rule.name,
          occurredOn: rule.next_due,
          source: "recurring",
          recurringId: rule.id,
        });
      } catch (err) {
        // Si el registro falla, devolvemos la regla a pendiente para poder reintentar.
        await db().from("recurring_rules")
          .update({
            pending_confirmation: true,
            next_due: rule.next_due,
            last_posted_on: rule.last_posted_on,
          })
          .eq("id", rule.id);
        throw err;
      }
      await answerCallbackQuery(callbackQueryId, "Registrado");
      await editMessageText(chatId, messageId, `✅ ${bold(rule.name)} registrado por ${formatCOP(rule.amount)}\nPróxima fecha: ${formatDateHuman(nextDue)}`);
    } else {
      await answerCallbackQuery(callbackQueryId, "Omitido");
      await editMessageText(chatId, messageId, `⏭️ ${bold(rule.name)} omitido\nPróxima fecha: ${formatDateHuman(nextDue)}`);
    }
    return;
  }

  // Ajustes: portada, submenús y edición de valores.
  if (parts[0] === "set") {
    const s = mergeSettings(user.settings);

    if (data === "set:done") {
      await answerCallbackQuery(callbackQueryId, "Ajustes guardados");
      await editMessageText(chatId, messageId, "✅ Ajustes guardados.", {
        reply_markup: { inline_keyboard: mainMenu() },
      });
      return;
    }

    if (parts[1] === "open") {
      const section: SettingsSection = parts[2] === "rem" || parts[2] === "sum" || parts[2] === "budget" ? parts[2] : "home";
      const view = settingsView(user, section);
      await answerCallbackQuery(callbackQueryId, "");
      await replyTo(chatId, view.text, view.keyboard, messageId);
      return;
    }

    if (data === "set:home") {
      const view = settingsView(user, "home");
      await answerCallbackQuery(callbackQueryId, "");
      await replyTo(chatId, view.text, view.keyboard, messageId);
      return;
    }

    if (parts[1] === "edit") {
      // Los botones usan rem_time/sum_time; se aceptan también los nombres completos.
      const aliases: Record<string, EditField> = {
        rem_time: "reminder_time",
        sum_time: "summary_time",
      };
      const field = (aliases[parts[2] || ""] ?? parts[2]) as EditField;
      if (!(field in EDIT_PROMPTS)) return answerCallbackQuery(callbackQueryId, "Opción inválida");
      await answerCallbackQuery(callbackQueryId, "Escribe el valor en el mensaje de abajo");
      await sendEditPrompt(chatId, field);
      return;
    }

    const patch: Partial<UserSettings> = {};
    if (data === "set:llm:toggle") patch.llm_enabled = !s.llm_enabled;
    if (data === "set:all:toggle") patch.notifications_enabled = !s.notifications_enabled;
    if (data === "set:rem:toggle") patch.reminder_enabled = !s.reminder_enabled;
    if (data === "set:sum:toggle") patch.summary_enabled = !s.summary_enabled;
    if (data === "set:sum:freq") patch.summary_frequency = s.summary_frequency === "daily" ? "weekly" : "daily";
    if (parts[1] === "sum" && parts[2] === "day" && parts[3] !== undefined) {
      const day = Number(parts[3]);
      if (Number.isInteger(day) && day >= 0 && day <= 6) patch.summary_weekday = day;
    }

    const updated = Object.keys(patch).length ? await updateUserSettings(userId, patch) : user;
    const section: SettingsSection =
      parts[1] === "rem" ? "rem" : parts[1] === "sum" ? "sum" : "home";
    const view = settingsView(updated, section);
    await answerCallbackQuery(callbackQueryId, Object.keys(patch).length ? "Actualizado" : "");
    await replyTo(chatId, view.text, view.keyboard, messageId);
    return;
  }

  await answerCallbackQuery(callbackQueryId, "");
}

export async function handleUpdate(update: TelegramUpdate): Promise<void> {
  const msg = update.message || update.edited_message;
  // Bot personal: ignorar grupos para no mezclar datos ni notificaciones entre usuarios.
  if (msg?.from && !msg.from.is_bot && msg.chat.type === "private") {
    const user = await ensureTelegramUser(msg.from.id, msg.chat.id, msg.from.username, msg.from.first_name);
    if (msg.voice || msg.audio || msg.photo || msg.document) {
      await handleImportMedia(user, msg.chat.id, msg);
    } else if (msg.text || msg.caption) {
      const text = (msg.text || msg.caption || "").trim();
      const replyToText = msg.reply_to_message?.text || "";
      if (replyToText && isOnboardingPrompt(replyToText)) {
        await handleOnboardingPromptReply(user, msg.chat.id, replyToText, text);
      } else if (replyToText && isLoanConvertPrompt(replyToText)) {
        await handleLoanConvertPromptReply(user, msg.chat.id, replyToText, text);
      } else {
        const promptField = msg.reply_to_message?.text ? detectPromptField(msg.reply_to_message.text) : null;
        if (promptField && msg.reply_to_message) {
          await handlePromptReply(user, msg.chat.id, promptField, text, msg.reply_to_message.message_id);
        } else if (text.startsWith("/")) {
          const [rawCmd, ...rest] = text.split(/\s+/);
          const cmd = rawCmd.split("@")[0].slice(1).toLowerCase();
          await handleCommand(user, msg.chat.id, cmd, rest.join(" ").trim(), msg.message_id);
        } else {
          await handleNaturalText(user, msg.chat.id, text);
        }
      }
    }
  }

  const cb = update.callback_query;
  if (cb?.from && (!cb.message?.chat.type || cb.message.chat.type === "private")) {
    await ensureTelegramUser(cb.from.id, cb.message?.chat.id ?? cb.from.id, cb.from.username, cb.from.first_name);
    await handleCallback(
      cb.from.id,
      cb.message?.chat.id ?? cb.from.id,
      cb.message?.message_id ?? 0,
      cb.id,
      cb.data || "",
    );
  }
}

export { sendNewConfirmation };
