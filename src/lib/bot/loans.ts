import { env } from "../env";
import { formatCOP, formatDateHuman } from "../format";
import { calculateLoan, LoanMathError, type LoanCalcInput, type LoanRateType, type LoanSolveMode } from "../loans/math";
import { createLoan, LoanMigrationError } from "../loans/repo";
import { extractAmounts, normalizeText } from "../parser/rules";
import { formatDaysOfMonth, normalizeDaysOfMonth } from "../recurrence";
import { getRecurringRules } from "../repo";
import { expandId, shortId } from "../shortid";
import { db } from "../supabase";
import { answerCallbackQuery, bold, editMessageText, sendMessage, type InlineButton } from "../telegram";
import type { RecurringRuleRow, UserRow } from "../types";
import { mainMenu } from "./keyboards";

const CONVERT_PROMPT_RE = /^🏦 Convertir \[rec:([A-Za-z0-9_-]+)\]/;

function ruleSchedule(rule: RecurringRuleRow): string {
  if (rule.frequency !== "monthly") return rule.frequency;
  const days = normalizeDaysOfMonth(
    rule.days_of_month && rule.days_of_month.length
      ? rule.days_of_month
      : rule.day_of_month
        ? [rule.day_of_month]
        : [],
  );
  if (days.length > 1) return `mensual · días ${formatDaysOfMonth(days)}`;
  if (days.length === 1) return `mensual · día ${days[0]}`;
  return "mensual";
}

async function editOrSend(chatId: number, messageId: number, text: string, keyboard: InlineButton[][]): Promise<void> {
  try {
    await editMessageText(chatId, messageId, text, { reply_markup: { inline_keyboard: keyboard } });
  } catch {
    await sendMessage(chatId, text, { reply_markup: { inline_keyboard: keyboard } });
  }
}

export async function sendRecurringPickerForLoan(userId: number, chatId: number, messageId: number): Promise<void> {
  const rules = await getRecurringRules(userId);
  if (!rules.length) {
    await editOrSend(chatId, messageId, "No tienes reglas recurrentes activas para convertir en préstamo.", mainMenu());
    return;
  }
  const rows: InlineButton[][] = rules.map((rule) => [
    {
      text: `${rule.name} · ${formatCOP(rule.amount)}`,
      callback_data: `rec:loanpick:${shortId(rule.id)}`,
    },
  ]);
  rows.push([{ text: "⬅️ Volver", callback_data: "menu:recurrentes" }]);
  await editOrSend(
    chatId,
    messageId,
    "🏦 ¿Cuál recurrente quieres convertir en préstamo?\nSe eliminará la regla recurrente y se creará un préstamo con cuotas, tasa y saldo.",
    rows,
  );
}

async function sendConvertPrompt(chatId: number, rule: RecurringRuleRow): Promise<void> {
  const lines = [
    `🏦 Convertir [rec:${shortId(rule.id)}]`,
    `${rule.name} · ${formatCOP(rule.amount)} · ${ruleSchedule(rule)}`,
    "",
    "Responde con: capital, tasa, tipo (EA/mensual), plazo (meses), cuota.",
    "Usa \"-\" en el dato que quieras calcular (solo uno).",
    "Ej: 2000000, 18, EA, 8, -",
  ];
  await sendMessage(chatId, lines.join("\n"), {
    reply_markup: { force_reply: true, input_field_placeholder: "2000000, 18, EA, 8, -", selective: true },
  });
}

export async function handleRecurringLoanPick(
  userId: number,
  chatId: number,
  _messageId: number,
  callbackQueryId: string,
  token: string,
): Promise<void> {
  const ruleId = expandId(token);
  if (!ruleId) return answerCallbackQuery(callbackQueryId, "Enlace inválido");
  const { data, error } = await db()
    .from("recurring_rules")
    .select("*")
    .eq("id", ruleId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) {
    console.error("[rec/loanpick]", error);
    return answerCallbackQuery(callbackQueryId, "No se pudo leer la regla");
  }
  if (!data) return answerCallbackQuery(callbackQueryId, "Esa regla ya no existe");
  await answerCallbackQuery(callbackQueryId, "Envía los datos en el mensaje de abajo");
  await sendConvertPrompt(chatId, data as RecurringRuleRow);
}

export function isLoanConvertPrompt(replyText: string): boolean {
  return CONVERT_PROMPT_RE.test(replyText.trim());
}

function parseNumeric(token: string): number | null {
  const raw = token.trim();
  if (!raw || raw === "-") return null;
  const cleaned = raw.replace(/\$/g, "").replace(/\s+/g, "").replace(/COP/gi, "");
  if (/^[-+]?0+(?:[.,]0+)?$/.test(cleaned)) return 0;
  const amount = extractAmounts(cleaned)[0]?.value;
  return amount === undefined ? null : amount;
}

function parseRateType(token: string): LoanRateType | null {
  const norm = normalizeText(token);
  if (/\b(ea|efectiva anual|anual)\b/.test(norm)) return "EA";
  if (/\b(mensual|mes|mv|nmv)\b/.test(norm)) return "monthly";
  return null;
}

export async function handleLoanConvertPromptReply(
  user: UserRow,
  chatId: number,
  replyToText: string,
  replyText: string,
): Promise<void> {
  const match = replyToText.trim().match(CONVERT_PROMPT_RE);
  if (!match) return;
  const ruleId = expandId(match[1]);
  if (!ruleId) {
    await sendMessage(chatId, "Enlace inválido. Vuelve a intentarlo desde /recurrentes.");
    return;
  }

  const { data: ruleRaw, error: ruleErr } = await db()
    .from("recurring_rules")
    .select("*")
    .eq("id", ruleId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (ruleErr) {
    console.error("[rec/loanconvert] rule", ruleErr);
    await sendMessage(chatId, "No pude leer la regla recurrente. Inténtalo de nuevo en un rato.");
    return;
  }
  if (!ruleRaw) {
    await sendMessage(chatId, "Esa regla recurrente ya no existe.");
    return;
  }
  const rule = ruleRaw as RecurringRuleRow;

  const tokens = replyText.split(/[,;\n]+/).map((t) => t.trim()).filter(Boolean);
  if (tokens.length !== 5) {
    await sendMessage(chatId, "Necesito 5 datos separados por coma: capital, tasa, tipo (EA/mensual), plazo, cuota.");
    await sendConvertPrompt(chatId, rule);
    return;
  }

  const unknownIndexes: number[] = [];
  tokens.forEach((token, index) => {
    if (token === "-") unknownIndexes.push(index);
  });
  if (unknownIndexes.length !== 1) {
    await sendMessage(chatId, "Marca con \"-\" exactamente uno de los cuatro valores numéricos (capital, tasa, plazo o cuota) para calcularlo.");
    await sendConvertPrompt(chatId, rule);
    return;
  }

  const unknown = unknownIndexes[0];
  if (unknown === 2) {
    await sendMessage(chatId, "El tipo de tasa debe ser EA o mensual; marca con \"-\" capital, tasa, plazo o cuota.");
    await sendConvertPrompt(chatId, rule);
    return;
  }

  const rateType = parseRateType(tokens[2]);
  if (!rateType) {
    await sendMessage(chatId, "El tipo de tasa debe ser EA o mensual (ej. EA).");
    await sendConvertPrompt(chatId, rule);
    return;
  }

  const principal = unknown === 0 ? undefined : parseNumeric(tokens[0]);
  const ratePct = unknown === 1 ? undefined : parseNumeric(tokens[1]);
  const termMonths = unknown === 3 ? undefined : parseNumeric(tokens[3]);
  const payment = unknown === 4 ? undefined : parseNumeric(tokens[4]);

  if (
    (unknown !== 0 && principal === null) ||
    (unknown !== 1 && ratePct === null) ||
    (unknown !== 3 && termMonths === null) ||
    (unknown !== 4 && payment === null)
  ) {
    await sendMessage(chatId, "No pude leer los números. Revisa el formato (ej. 2000000, 18, EA, 8, -).");
    await sendConvertPrompt(chatId, rule);
    return;
  }

  const mode: LoanSolveMode =
    unknown === 0 ? "principal" : unknown === 1 ? "rate" : unknown === 3 ? "term" : "payment";

  let calculation;
  try {
    const input: LoanCalcInput = {
      mode,
      principal: principal ?? undefined,
      ratePct: ratePct ?? undefined,
      rateType,
      termMonths: termMonths ?? undefined,
      payment: payment ?? undefined,
    };
    calculation = calculateLoan(input);
  } catch (err) {
    const message = err instanceof LoanMathError ? err.message : "Los datos no son válidos.";
    await sendMessage(chatId, `No pude calcular el préstamo: ${message}`);
    await sendConvertPrompt(chatId, rule);
    return;
  }

  try {
    await createLoan(user.id, {
      name: rule.name,
      direction: rule.type === "expense" ? "debt" : "receivable",
      calculation,
      firstDue: rule.next_due,
      accountId: rule.account_id,
      categoryId: rule.category_id,
    });
  } catch (err) {
    console.error("[rec/loanconvert] create", err);
    const message =
      err instanceof LoanMigrationError
        ? "Los préstamos no están disponibles en este momento. Inténtalo más tarde."
        : "No pude crear el préstamo. Inténtalo de nuevo en un rato.";
    await sendMessage(chatId, message);
    return;
  }

  try {
    await db().from("recurring_rules").delete().eq("id", rule.id).eq("user_id", user.id);
  } catch (err) {
    console.warn("[rec/loanconvert] no se pudo eliminar la regla recurrente:", err);
  }

  const rateLabel = `${calculation.ratePct.toFixed(4).replace(/\.?0+$/, "")}% ${calculation.rateType === "EA" ? "EA" : "mensual"}`;
  const lines = [
    `✅ ${bold("Préstamo creado")}`,
    `${bold(rule.name)} · ${bold(formatCOP(calculation.principal))}`,
    `Tasa: ${rateLabel} · Plazo: ${calculation.termMonths} cuota(s)`,
    `Cuota: ${bold(formatCOP(calculation.payment))}${Math.abs(calculation.finalPayment - calculation.payment) > 1 ? ` (última ${formatCOP(calculation.finalPayment)})` : ""}`,
    `Total a pagar: ${formatCOP(calculation.totalPaid)} · Intereses: ${formatCOP(calculation.totalInterest)}`,
    `Primera cuota: ${formatDateHuman(rule.next_due)}`,
    "",
    "Se eliminó la regla recurrente para evitar duplicados. Puedes gestionar pagos y abonos en la web → Préstamos.",
  ];

  const keyboard: InlineButton[][] = [];
  if (env.appUrl()) keyboard.push([{ text: "📱 Abrir Préstamos en la web", url: `${env.appUrl()}/prestamos` }]);
  keyboard.push(...mainMenu());
  await sendMessage(chatId, lines.join("\n"), { reply_markup: { inline_keyboard: keyboard } });
}
