import { escapeHtml, formatCOP, formatDateHuman, todayInBogota, toNumber } from "../format";
import { getOnboardingState, markOnboardingStep, saveInitialBalances, type OnboardingState } from "../onboarding";
import { formatDaysOfMonth, normalizeDaysOfMonth } from "../recurrence";
import { extractAmounts, matchAccount, matchKeyword, normalizeText } from "../parser/rules";
import {
  cancelPendingRecurring,
  claimPendingRecurring,
  createRecurringRule,
  nextDueFor,
  releasePendingRecurring,
  type PendingRecurringRow,
} from "../recurring";
import { findRecurringTemplate, FREQUENCY_LABELS, RECURRING_TEMPLATES, type RecurringTemplate } from "../recurring-templates";
import { getAccounts, getCategories } from "../repo";
import { expandId, shortId } from "../shortid";
import { db } from "../supabase";
import { answerCallbackQuery, bold, editMessageText, sendMessage, type InlineButton } from "../telegram";
import type { Frequency, RecurringRuleRow, TransactionRow, UserRow } from "../types";
import { mainMenu } from "./keyboards";

const BALANCE_PROMPT_START = "💳 Configura tus saldos iniciales";
const TEMPLATE_PROMPT_RE = /^🔁 Plantilla \[([a-z0-9_-]+)\]/i;
const CONVERT_PROMPT_RE = /^🔁 Recurrente \[tx:([A-Za-z0-9_-]+)\]/;

async function updatePanel(chatId: number, messageId: number, text: string, keyboard: InlineButton[][]): Promise<void> {
  try {
    await editMessageText(chatId, messageId, text, { reply_markup: { inline_keyboard: keyboard } });
  } catch {
    await sendMessage(chatId, text, { reply_markup: { inline_keyboard: keyboard } });
  }
}

export async function buildOnboardingView(
  userId: number,
): Promise<{ text: string; keyboard: InlineButton[][]; state: OnboardingState }> {
  const state = await getOnboardingState(userId);
  const doneCount = [state.balancesDone, state.recurringDone, state.movementsDone].filter(Boolean).length;
  const line = (done: boolean, n: number, label: string) => `${done ? "✅" : "⬜"} ${n}. ${label}`;

  const text = [
    `🚀 Puesta a punto (${doneCount}/3)`,
    "",
    line(state.balancesDone, 1, "Saldos iniciales"),
    line(state.recurringDone, 2, "Gastos recurrentes"),
    line(state.movementsDone, 3, "Primeros movimientos"),
    "",
    state.allDone
      ? "¡Todo listo! Ya puedes usar tu bot con normalidad."
      : "Completa los pasos que quieras; puedes omitir esta puesta a punto cuando quieras.",
  ].join("\n");

  const keyboard: InlineButton[][] = [];
  if (!state.allDone && !state.dismissed) {
    const row1: InlineButton[] = [];
    if (!state.balancesDone) row1.push({ text: "💳 Configurar saldos", callback_data: "onb:balances" });
    if (!state.recurringDone) row1.push({ text: "🔁 Plantillas recurrentes", callback_data: "onb:recurring" });
    if (row1.length) keyboard.push(row1);

    const row2: InlineButton[] = [];
    if (!state.movementsDone) {
      row2.push({ text: "📥 Importar", callback_data: "onb:import" });
      row2.push({ text: "✍️ Registrar gasto", callback_data: "onb:write" });
    }
    if (row2.length) keyboard.push(row2);
    keyboard.push([{ text: "Omitir puesta a punto", callback_data: "onb:dismiss" }]);
  }
  keyboard.push(...mainMenu());
  return { text, keyboard, state };
}

export async function sendOnboardingPanel(userId: number, chatId: number, prefix?: string): Promise<OnboardingState> {
  const view = await buildOnboardingView(userId);
  await sendMessage(chatId, prefix ? `${prefix}\n\n${view.text}` : view.text, {
    reply_markup: { inline_keyboard: view.keyboard },
  });
  return view.state;
}

async function sendBalancePrompt(chatId: number, userId: number): Promise<void> {
  const accounts = await getAccounts(userId);
  if (!accounts.length) {
    await sendMessage(chatId, "No encontré cuentas activas para configurar.", {
      reply_markup: { inline_keyboard: mainMenu() },
    });
    return;
  }
  const lines = [
    BALANCE_PROMPT_START,
    "",
    "Responde a este mensaje con el saldo actual de cada cuenta en este orden, separados por coma:",
    ...accounts.map((a, i) => `${i + 1}. ${escapeHtml(a.name)}`),
    "",
    "Ejemplo: 500000, 1200000, 0, 250000, 3000000",
    "Si quieres empezar en 0, responde: 0",
  ];
  await sendMessage(chatId, lines.join("\n"), {
    reply_markup: {
      force_reply: true,
      input_field_placeholder: "500000, 0, ...",
      selective: true,
    },
  });
}

async function sendTemplatePrompt(chatId: number, template: RecurringTemplate): Promise<void> {
  const lines = [
    `🔁 Plantilla [${template.key}]`,
    `${template.name} (${template.type === "income" ? "Ingreso" : "Gasto"})`,
    "",
    "Responde a este mensaje con: monto, día de pago (1-28), cuenta opcional.",
    "Ejemplo: 1200000, 5, Efectivo",
    `Día sugerido: ${template.dayOfMonth}`,
  ];
  await sendMessage(chatId, lines.join("\n"), {
    reply_markup: {
      force_reply: true,
      input_field_placeholder: "1200000, 5, Efectivo",
      selective: true,
    },
  });
}

export async function sendConvertToRecurringPrompt(chatId: number, tx: TransactionRow): Promise<void> {
  const lines = [
    `🔁 Recurrente [tx:${shortId(tx.id)}]`,
    `${escapeHtml(tx.description)} · ${bold(formatCOP(tx.amount))}`,
    "",
    "Responde a este mensaje con la frecuencia y el día (ej. mensual, 5).",
    "Frecuencias: semanal, quincenal, mensual, anual.",
  ];
  await sendMessage(chatId, lines.join("\n"), {
    reply_markup: {
      force_reply: true,
      input_field_placeholder: "mensual, 5",
      selective: true,
    },
  });
}

export function isOnboardingPrompt(replyText: string): boolean {
  const text = replyText.trim();
  return (
    text.startsWith(BALANCE_PROMPT_START) ||
    TEMPLATE_PROMPT_RE.test(text) ||
    CONVERT_PROMPT_RE.test(text)
  );
}

function parseNumberToken(token: string): number | null {
  const clean = token.trim().replace(/\$/g, "").replace(/\s+/g, "");
  if (!clean) return null;
  const negative = clean.startsWith("-");
  const body = clean.replace(/^[-+]/, "");
  if (body === "0") return 0;
  const amount = extractAmounts(body)[0]?.value;
  if (amount === undefined) return null;
  return negative ? -amount : amount;
}

function parseBalanceReply(replyText: string, count: number): number[] | null {
  const norm = normalizeText(replyText);
  if (norm === "0" || norm === "cero" || norm === "todo 0" || norm === "todos 0") {
    return Array.from({ length: count }, () => 0);
  }
  const tokens = replyText.split(/[,;\n]+/).map((t) => t.trim()).filter(Boolean);
  if (tokens.length !== count) return null;
  const values: number[] = [];
  for (const token of tokens) {
    const value = parseNumberToken(token);
    if (value === null) return null;
    values.push(value);
  }
  return values;
}

function parseFrequencyFromReply(raw: string): Frequency {
  const norm = normalizeText(raw);
  if (/\b(cada quincena|quincenal|quincenas)\b/.test(norm)) return "biweekly";
  if (/\b(cada semana|semanal|semanales|semanas)\b/.test(norm)) return "weekly";
  if (/\b(cada ano|anual|anuales|al ano)\b/.test(norm)) return "yearly";
  return "monthly";
}

function parseDayFromReply(raw: string, fallback: number): number {
  const norm = normalizeText(raw);
  const explicit = norm.match(/\bdia\s+(\d{1,2})\b/);
  const anyNumber = norm.match(/\b(\d{1,2})\b/);
  const value = Number(explicit?.[1] ?? anyNumber?.[1] ?? fallback);
  if (!Number.isFinite(value) || value < 1 || value > 28) return Math.min(28, Math.max(1, fallback));
  return value;
}

async function resolveTemplateCategory(
  userId: number,
  template: RecurringTemplate,
): Promise<string | null> {
  const categories = await getCategories(userId);
  const kind = template.type;
  const exact = categories.find(
    (c) => c.kind === kind && normalizeText(c.name) === normalizeText(template.categoryName),
  );
  if (exact) return exact.id;
  const byKeyword = matchKeyword(template.name, categories, kind).category;
  if (byKeyword) return byKeyword.id;
  return (
    categories.find((c) => c.kind === kind && c.name.startsWith("Otros")) ??
    categories.find((c) => c.kind === kind) ??
    null
  )?.id ?? null;
}

function recurringDaysLabel(rule: RecurringRuleRow): string {
  if (rule.frequency !== "monthly") return "";
  const days = normalizeDaysOfMonth(
    rule.days_of_month && rule.days_of_month.length
      ? rule.days_of_month
      : rule.day_of_month
        ? [rule.day_of_month]
        : [],
  );
  if (!days.length) return "";
  return days.length > 1 ? ` · días ${formatDaysOfMonth(days)}` : ` · día ${days[0]}`;
}

function recurringConfirmation(rule: RecurringRuleRow, accountName: string, categoryName: string): string {
  return [
    "✅ Recurrente creado",
    `${bold(rule.name)} · ${bold(formatCOP(rule.amount))}`,
    `Cuenta: ${escapeHtml(accountName)} · Categoría: ${escapeHtml(categoryName)}`,
    `Frecuencia: ${FREQUENCY_LABELS[rule.frequency]}${recurringDaysLabel(rule)}`,
    `Próximo vencimiento: ${formatDateHuman(rule.next_due)}`,
  ].join("\n");
}

async function sendRecurringConfirmation(userId: number, chatId: number, rule: RecurringRuleRow, accountName: string, categoryName: string): Promise<void> {
  const confirmation = recurringConfirmation(rule, accountName, categoryName);
  const view = await buildOnboardingView(userId);
  if (!view.state.allDone && !view.state.dismissed) {
    await sendMessage(chatId, `${confirmation}\n\n${view.text}`, {
      reply_markup: { inline_keyboard: view.keyboard },
    });
  } else {
    await sendMessage(chatId, confirmation, { reply_markup: { inline_keyboard: mainMenu() } });
  }
}

async function handleBalancesReply(user: UserRow, chatId: number, replyText: string): Promise<void> {
  const accounts = await getAccounts(user.id);
  const values = parseBalanceReply(replyText, accounts.length);
  if (!values) {
    await sendMessage(
      chatId,
      `Necesito ${accounts.length} valores separados por coma (o responde 0 para empezar en 0).`,
    );
    await sendBalancePrompt(chatId, user.id);
    return;
  }
  try {
    await saveInitialBalances(
      user.id,
      accounts.map((account, index) => ({ account_id: account.id, balance: values[index] })),
    );
    const updated = await getAccounts(user.id);
    const lines = [
      "✅ Saldos iniciales guardados",
      ...updated.map((a) => `• ${escapeHtml(a.name)}: ${bold(formatCOP(a.balance))}`),
    ];
    const view = await buildOnboardingView(user.id);
    await sendMessage(chatId, `${lines.join("\n")}\n\n${view.text}`, {
      reply_markup: { inline_keyboard: view.keyboard },
    });
  } catch (err) {
    console.error("[onboarding/balances]", err);
    await sendMessage(chatId, "No pude guardar los saldos en este momento. Inténtalo de nuevo en un rato.");
  }
}

async function handleTemplateReply(
  user: UserRow,
  chatId: number,
  template: RecurringTemplate,
  replyText: string,
): Promise<void> {
  const tokens = replyText.split(/[,;\n]+/).map((t) => t.trim()).filter(Boolean);
  const amount = tokens[0] ? parseNumberToken(tokens[0]) : null;
  if (!amount || amount <= 0) {
    await sendMessage(chatId, "No entendí el monto. Responde con: monto, día (1-28), cuenta opcional.");
    await sendTemplatePrompt(chatId, template);
    return;
  }
  const dayToken = tokens[1] || "";
  const dayNumber = Number(dayToken.replace(/\D/g, ""));
  const day =
    template.frequency === "monthly"
      ? Number.isInteger(dayNumber) && dayNumber >= 1 && dayNumber <= 28
        ? dayNumber
        : template.dayOfMonth
      : null;

  const accounts = await getAccounts(user.id);
  if (!accounts.length) {
    await sendMessage(chatId, "No tienes cuentas activas para asignar la regla.");
    return;
  }
  const accountByName = tokens[2]
    ? accounts.find((a) => normalizeText(a.name) === normalizeText(tokens[2])) ??
      matchAccount(tokens[2], accounts)
    : null;
  const account = accountByName ?? accounts[0];

  try {
    const categoryId = await resolveTemplateCategory(user.id, template);
    const categories = await getCategories(user.id);
    const categoryName = categories.find((c) => c.id === categoryId)?.name ?? "Sin categoría";
    const rule = await createRecurringRule(user.id, {
      name: template.name,
      type: template.type,
      amount,
      accountId: account.id,
      categoryId,
      frequency: template.frequency,
      dayOfMonth: day,
      nextDue: nextDueFor(template.frequency, day),
      confirmBeforePosting: true,
    });
    await sendRecurringConfirmation(user.id, chatId, rule, account.name, categoryName);
  } catch (err) {
    console.error("[onboarding/template]", err);
    await sendMessage(chatId, "No pude crear el recurrente en este momento. Inténtalo de nuevo en un rato.");
  }
}

async function handleConvertReply(user: UserRow, chatId: number, txId: string, replyText: string): Promise<void> {
  const { data: txRaw, error } = await db()
    .from("transactions")
    .select("*")
    .eq("id", txId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (error) throw error;
  if (!txRaw) {
    await sendMessage(chatId, "Ese movimiento ya no existe.");
    return;
  }
  const tx = txRaw as TransactionRow;
  if (tx.type === "transfer") {
    await sendMessage(chatId, "Las transferencias no se pueden guardar como recurrente.");
    return;
  }

  const frequency = parseFrequencyFromReply(replyText);
  const day = frequency === "monthly" ? parseDayFromReply(replyText, Number(todayInBogota().slice(8, 10))) : null;
  const accounts = await getAccounts(user.id);
  const account = accounts.find((a) => a.id === tx.account_id) ?? accounts[0];
  if (!account) {
    await sendMessage(chatId, "No tienes cuentas activas para asignar la regla.");
    return;
  }
  const categories = await getCategories(user.id);
  const category = categories.find((c) => c.id === tx.category_id) ?? null;

  try {
    const rule = await createRecurringRule(user.id, {
      name: tx.description,
      type: tx.type,
      amount: toNumber(tx.amount),
      accountId: account.id,
      categoryId: category?.id ?? null,
      frequency,
      dayOfMonth: day,
      nextDue: nextDueFor(frequency, day),
      confirmBeforePosting: true,
    });
    await sendRecurringConfirmation(user.id, chatId, rule, account.name, category?.name ?? "Sin categoría");
  } catch (err) {
    console.error("[onboarding/convert]", err);
    await sendMessage(chatId, "No pude crear el recurrente en este momento. Inténtalo de nuevo en un rato.");
  }
}

export async function handleOnboardingPromptReply(
  user: UserRow,
  chatId: number,
  replyToText: string,
  replyText: string,
): Promise<void> {
  const promptText = replyToText.trim();
  if (promptText.startsWith(BALANCE_PROMPT_START)) {
    await handleBalancesReply(user, chatId, replyText);
    return;
  }
  const templateMatch = promptText.match(TEMPLATE_PROMPT_RE);
  if (templateMatch) {
    const template = findRecurringTemplate(templateMatch[1]);
    if (!template) {
      await sendMessage(chatId, "No encontré esa plantilla. Usa /start para volver a la puesta a punto.");
      return;
    }
    await handleTemplateReply(user, chatId, template, replyText);
    return;
  }
  const convertMatch = promptText.match(CONVERT_PROMPT_RE);
  if (convertMatch) {
    const txId = expandId(convertMatch[1]);
    if (!txId) {
      await sendMessage(chatId, "Enlace inválido.");
      return;
    }
    await handleConvertReply(user, chatId, txId, replyText);
  }
}

export async function handleOnboardingCallback(
  user: UserRow,
  chatId: number,
  messageId: number,
  callbackQueryId: string,
  parts: string[],
): Promise<void> {
  const action = parts[1] || "";
  await answerCallbackQuery(callbackQueryId, "");

  if (action === "balances") {
    await sendBalancePrompt(chatId, user.id);
    return;
  }

  if (action === "recurring") {
    const buttons: InlineButton[][] = [];
    for (let i = 0; i < RECURRING_TEMPLATES.length; i += 2) {
      const row: InlineButton[] = [];
      for (const template of RECURRING_TEMPLATES.slice(i, i + 2)) {
        row.push({ text: template.name, callback_data: `onb:tpl:${template.key}` });
      }
      buttons.push(row);
    }
    buttons.push([{ text: "⬅️ Volver", callback_data: "onb:show" }]);
    await updatePanel(
      chatId,
      messageId,
      [
        "🔁 Plantillas recurrentes",
        "",
        "Elige una plantilla y te pregunto solo el monto y el día de pago.",
        "Después podrás editarla o pausarla en /recurrentes.",
      ].join("\n"),
      buttons,
    );
    return;
  }

  if (action === "tpl") {
    const template = findRecurringTemplate(parts[2] || "");
    if (!template) {
      await sendMessage(chatId, "No encontré esa plantilla.");
      return;
    }
    await sendTemplatePrompt(chatId, template);
    return;
  }

  if (action === "import") {
    await updatePanel(
      chatId,
      messageId,
      [
        "📥 Importar movimientos",
        "",
        "Envíame una nota de voz, una foto de tu cuaderno o un archivo Excel (.xlsx)/CSV.",
        "Te mostraré lo extraído y tú confirmas antes de guardar nada.",
      ].join("\n"),
      [[{ text: "⬅️ Volver", callback_data: "onb:show" }]],
    );
    return;
  }

  if (action === "write") {
    await updatePanel(
      chatId,
      messageId,
      [
        "✍️ Registra tu primer movimiento",
        "",
        "Escríbeme algo como:",
        "<code>café 3.500 nequi</code>",
        "o",
        "<code>recibí nómina 4.200.000</code>",
        "",
        "Si no es claro si es gasto o ingreso, te preguntaré con botones.",
      ].join("\n"),
      [[{ text: "⬅️ Volver", callback_data: "onb:show" }]],
    );
    return;
  }

  if (action === "dismiss") {
    try {
      await markOnboardingStep(user.id, "dismiss");
      await updatePanel(chatId, messageId, "Puesta a punto omitida. Aquí tienes tu menú:", mainMenu());
    } catch (err) {
      console.error("[onboarding/dismiss]", err);
      await updatePanel(chatId, messageId, "No pude omitir la puesta a punto en este momento.", mainMenu());
    }
    return;
  }

  // action === "show" o desconocido: mostrar el panel actualizado
  const view = await buildOnboardingView(user.id);
  await updatePanel(chatId, messageId, view.text, view.keyboard);
}

export async function handleRecurringDraftCallback(
  userId: number,
  chatId: number,
  messageId: number,
  callbackQueryId: string,
  action: string,
  token: string,
): Promise<void> {
  const draftId = expandId(token);
  if (!draftId) {
    await answerCallbackQuery(callbackQueryId, "Enlace inválido");
    return;
  }

  if (action === "no") {
    try {
      const cancelled = await cancelPendingRecurring(draftId, userId);
      await answerCallbackQuery(callbackQueryId, cancelled ? "Cancelado" : "Ya fue procesada");
      if (cancelled) {
        await updatePanel(chatId, messageId, "No se creó la regla recurrente.", mainMenu());
      }
    } catch (err) {
      console.error("[recurring/draft/cancel]", err);
      await answerCallbackQuery(callbackQueryId, "No se pudo cancelar");
    }
    return;
  }

  if (action !== "yes") {
    await answerCallbackQuery(callbackQueryId, "");
    return;
  }

  await answerCallbackQuery(callbackQueryId, "Creando recurrente…");
  let draft: PendingRecurringRow | null;
  try {
    draft = await claimPendingRecurring(draftId, userId);
  } catch (err) {
    console.error("[recurring/draft/claim]", err);
    await answerCallbackQuery(callbackQueryId, "No se pudo procesar");
    return;
  }
  if (!draft) {
    await answerCallbackQuery(callbackQueryId, "Esta confirmación expiró o ya fue procesada");
    return;
  }

  let rule: RecurringRuleRow;
  let accountName: string;
  let categoryName: string;
  try {
    const [accounts, categories] = await Promise.all([getAccounts(userId), getCategories(userId)]);
    const account = accounts.find((a) => a.id === draft.account_id) ?? accounts[0];
    if (!account) throw new Error("No hay cuentas activas");
    const category = categories.find((c) => c.id === draft.category_id) ?? null;
    rule = await createRecurringRule(userId, {
      name: draft.name,
      type: draft.type,
      amount: toNumber(draft.amount),
      accountId: account.id,
      categoryId: category?.id ?? null,
      frequency: draft.frequency,
      dayOfMonth: draft.day_of_month,
      daysOfMonth: draft.days_of_month && draft.days_of_month.length ? draft.days_of_month : draft.day_of_month ? [draft.day_of_month] : [],
      nextDue: draft.next_due,
      confirmBeforePosting: draft.confirm_before_posting,
    });
    accountName = account.name;
    categoryName = category?.name ?? "Sin categoría";
  } catch (err) {
    console.error("[recurring/draft/confirm]", err);
    await releasePendingRecurring(draftId, userId).catch(() => undefined);
    await answerCallbackQuery(callbackQueryId, "No se pudo crear");
    await sendMessage(chatId, "No pude crear la regla recurrente. Inténtalo de nuevo en un rato.").catch(() => undefined);
    return;
  }

  const confirmation = recurringConfirmation(rule, accountName, categoryName);
  const view = await buildOnboardingView(userId);
  await updatePanel(
    chatId,
    messageId,
    !view.state.allDone && !view.state.dismissed ? `${confirmation}\n\n${view.text}` : confirmation,
    !view.state.allDone && !view.state.dismissed ? view.keyboard : mainMenu(),
  );
}

export function recurringDraftPreviewText(draft: {
  name: string;
  amount: number;
  type: "expense" | "income";
  accountName: string;
  categoryName: string;
  frequency: Frequency;
  dayOfMonth: number | null;
  nextDue: string;
}): string {
  return [
    "🔁 ¿Crear regla recurrente?",
    "",
    `${bold(draft.name)} · ${bold(formatCOP(draft.amount))}`,
    `Tipo: ${draft.type === "income" ? "Ingreso" : "Gasto"} · ${FREQUENCY_LABELS[draft.frequency]}${draft.dayOfMonth ? ` · día ${draft.dayOfMonth}` : ""}`,
    `Cuenta: ${escapeHtml(draft.accountName)} · Categoría: ${escapeHtml(draft.categoryName)}`,
    `Próximo vencimiento: ${formatDateHuman(draft.nextDue)}`,
  ].join("\n");
}
