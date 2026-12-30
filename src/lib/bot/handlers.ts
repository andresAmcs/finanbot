import { mergeSettings } from "../defaults";
import { env } from "../env";
import { formatCOP, formatDateHuman, todayInBogota, toNumber } from "../format";
import { advanceDue, adjustTime, runJobs } from "../jobs/run";
import { linkTelegramAccount } from "../link";
import { issueLoginCode } from "../login-codes";
import { clearAuthAttempts, consumeAuthAttempt } from "../rate-limit";
import { parseNaturalLanguage } from "../parser";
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
import { mainMenu, settingsKeyboard, txActions } from "./keyboards";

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

function settingsText(user: UserRow): string {
  const s = mergeSettings(user.settings);
  const days = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
  return [
    bold("⚙️ Ajustes de notificaciones"),
    `Recordatorio diario: ${s.reminder_enabled ? s.reminder_time : "desactivado"}`,
    `Resumen: ${s.summary_enabled ? (s.summary_frequency === "daily" ? "diario" : `semanal (${days[s.summary_weekday]})`) : "desactivado"} a las ${s.summary_time}`,
    `Alerta de presupuesto: ${s.budget_alert_pct}%`,
    `Presupuesto global: ${s.global_budget > 0 ? formatCOP(s.global_budget) : "sin límite"}`,
    `Interpretación con IA: ${s.llm_enabled ? "activada" : "desactivada"}`,
    `Notificaciones: ${s.notifications_enabled ? "activas" : "en pausa"}`,
  ].join("\n");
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

async function showSummary(user: UserRow, chatId: number, monthDate: string, messageId?: number): Promise<void> {
  const snapshot = await getMonthlySnapshot(user.id, monthDate);
  const categories = await getCategories(user.id);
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
  await replyTo(chatId, lines.join("\n"), mainMenu(), messageId);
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
      lines.push(
        `• ${r.name}: ${formatCOP(r.amount)} · ${r.frequency} · próx. ${formatDateHuman(r.next_due)} · ${acc?.name || ""}${r.pending_confirmation ? " ⏳" : ""}`,
      );
    }
  }
  const pendingButtons = rules
    .filter((r) => r.pending_confirmation)
    .map((r) => [
      { text: `✅ ${r.name}`, callback_data: `rec:yes:${shortId(r.id)}:${r.next_due}` },
      { text: `⏭️ Omitir`, callback_data: `rec:no:${shortId(r.id)}:${r.next_due}` },
    ]);
  await replyTo(
    chatId,
    lines.join("\n"),
    pendingButtons.length ? [...pendingButtons, ...mainMenu()] : mainMenu(),
    messageId,
  );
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
    case "ajustes": {
      const s = mergeSettings(user.settings);
      return replyTo(
        chatId,
        settingsText(user),
        settingsKeyboard(s.llm_enabled, s.notifications_enabled),
        messageId,
      );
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
          "Comandos: /resumen · /cuentas · /presupuestos · /recurrentes · /ajustes · /login",
          "",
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
    case "start":
      await sendMessage(
        chatId,
        `¡Hola, ${user.first_name}! 👋\n\nRegistra un gasto escribiendo, por ejemplo:\n<code>café 3.500 nequi</code>\n\nUsa los botones o /ayuda para ver las opciones.`,
        { reply_markup: { inline_keyboard: mainMenu() } },
      );
      return;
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
        await sendMessage(chatId, `No pude vincular: ${errorMessage(err)}`).catch((sendErr) => {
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
  const [accounts, categories] = await Promise.all([getAccounts(user.id), getCategories(user.id)]);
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

    const nextDue = advanceDue(rule.next_due, rule.frequency, rule.day_of_month);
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

  // Ajustes
  if (parts[0] === "set") {
    const s = mergeSettings(user.settings);
    const patch: Partial<UserSettings> = {};
    if (data === "set:rem:-30") patch.reminder_time = adjustTime(s.reminder_time, -30);
    if (data === "set:rem:+30") patch.reminder_time = adjustTime(s.reminder_time, 30);
    if (data === "set:sum:+30") patch.summary_time = adjustTime(s.summary_time, 30);
    if (data === "set:sum:-30") patch.summary_time = adjustTime(s.summary_time, -30);
    if (data === "set:sum:freq") patch.summary_frequency = s.summary_frequency === "daily" ? "weekly" : "daily";
    if (data === "set:sum:day") patch.summary_weekday = (s.summary_weekday + 1) % 7;
    if (data === "set:llm:toggle") patch.llm_enabled = !s.llm_enabled;
    if (data === "set:all:toggle") patch.notifications_enabled = !s.notifications_enabled;
    if (data === "set:done") {
      await answerCallbackQuery(callbackQueryId, "Ajustes guardados");
      await editMessageText(chatId, messageId, "✅ Ajustes guardados.", {
        reply_markup: { inline_keyboard: mainMenu() },
      });
      return;
    }
    const updated = await updateUserSettings(userId, patch);
    const updatedSettings = mergeSettings(updated.settings);
    await answerCallbackQuery(callbackQueryId, "Actualizado");
    await editMessageText(chatId, messageId, settingsText(updated), {
      reply_markup: { inline_keyboard: settingsKeyboard(updatedSettings.llm_enabled, updatedSettings.notifications_enabled) },
    });
    return;
  }

  await answerCallbackQuery(callbackQueryId, "");
}

export async function handleUpdate(update: TelegramUpdate): Promise<void> {
  const msg = update.message || update.edited_message;
  // Bot personal: ignorar grupos para no mezclar datos ni notificaciones entre usuarios.
  if (msg?.from && !msg.from.is_bot && msg.chat.type === "private" && (msg.text || msg.caption)) {
    const user = await ensureTelegramUser(msg.from.id, msg.chat.id, msg.from.username, msg.from.first_name);
    const text = (msg.text || msg.caption || "").trim();
    if (text.startsWith("/")) {
      const [rawCmd, ...rest] = text.split(/\s+/);
      const cmd = rawCmd.split("@")[0].slice(1).toLowerCase();
      await handleCommand(user, msg.chat.id, cmd, rest.join(" ").trim(), msg.message_id);
    } else {
      await handleNaturalText(user, msg.chat.id, text);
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
