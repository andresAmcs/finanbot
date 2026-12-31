import { escapeHtml } from "./format";
import { env } from "./env";

export interface TelegramUser {
  id: number;
  is_bot?: boolean;
  first_name: string;
  last_name?: string;
  username?: string;
  language_code?: string;
}

export interface TelegramMessage {
  message_id: number;
  date: number;
  chat: { id: number; type: string; title?: string };
  from?: TelegramUser;
  text?: string;
  caption?: string;
  reply_to_message?: TelegramMessage;
}

export interface TelegramCallbackQuery {
  id: string;
  from: TelegramUser;
  message?: TelegramMessage;
  data?: string;
}

export interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
  edited_message?: TelegramMessage;
  callback_query?: TelegramCallbackQuery;
}

export interface InlineButton {
  text: string;
  callback_data: string;
}

export interface SendMessageOptions {
  parse_mode?: "HTML" | "MarkdownV2";
  reply_markup?: {
    inline_keyboard?: InlineButton[][];
    keyboard?: Array<Array<{ text: string }>>;
    resize_keyboard?: boolean;
    one_time_keyboard?: boolean;
    force_reply?: boolean;
    input_field_placeholder?: string;
    selective?: boolean;
  };
  disable_notification?: boolean;
}

export async function telegramApi<T = unknown>(
  method: string,
  body: Record<string, unknown>,
): Promise<T> {
  const res = await fetch(`https://api.telegram.org/bot${env.botToken()}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  const data = (await res.json()) as { ok: boolean; result?: T; description?: string };
  if (!data.ok) {
    throw new Error(`Telegram ${method}: ${data.description || res.statusText}`);
  }
  return data.result as T;
}

export async function sendMessage(
  chatId: number,
  text: string,
  options: SendMessageOptions = {},
): Promise<void> {
  await telegramApi("sendMessage", {
    chat_id: chatId,
    text,
    parse_mode: "HTML",
    ...options,
  });
}

/** Mensaje en negrita seguro (escape HTML) */
export function bold(text: string): string {
  return `<b>${escapeHtml(text)}</b>`;
}

export async function answerCallbackQuery(
  callbackId: string,
  text?: string,
): Promise<void> {
  try {
    await telegramApi("answerCallbackQuery", { callback_query_id: callbackId, text });
  } catch (err) {
    // El ID de callback expira rápido (~10s) o puede ser inválido; no debe tumbar el handler.
    console.warn("[telegram] answerCallbackQuery ignorado:", err instanceof Error ? err.message : err);
  }
}

/** Indicador "escribiendo…" en el chat (no falla si Telegram lo rechaza). */
export async function sendChatAction(chatId: number, action = "typing"): Promise<void> {
  try {
    await telegramApi("sendChatAction", { chat_id: chatId, action });
  } catch (err) {
    console.warn("[telegram] sendChatAction ignorado:", err instanceof Error ? err.message : err);
  }
}

export async function editMessageText(
  chatId: number,
  messageId: number,
  text: string,
  options: SendMessageOptions = {},
): Promise<void> {
  await telegramApi("editMessageText", {
    chat_id: chatId,
    message_id: messageId,
    text,
    parse_mode: "HTML",
    ...options,
  });
}

export async function registerWebhook(url: string, secret: string): Promise<void> {
  await telegramApi("setWebhook", { url, secret_token: secret, drop_pending_updates: false });
}

/** Menú nativo de comandos del bot (botón ☰ de Telegram). */
export const BOT_COMMANDS = [
  { command: "resumen", description: "Resumen del mes" },
  { command: "cuentas", description: "Saldos por cuenta" },
  { command: "presupuestos", description: "Presupuestos del mes" },
  { command: "recurrentes", description: "Pagos e ingresos fijos" },
  { command: "ajustes", description: "Horarios y notificaciones" },
  { command: "login", description: "Código para entrar a la web" },
  { command: "ayuda", description: "Ejemplos y comandos" },
] as const;

export async function registerCommands(): Promise<void> {
  await telegramApi("setMyCommands", { commands: BOT_COMMANDS });
  await telegramApi("setChatMenuButton", { menu_button: { type: "commands" } });
}
