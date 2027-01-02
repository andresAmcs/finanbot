import { mainMenu } from "../bot/keyboards";
import { mergeSettings } from "../defaults";
import { env } from "../env";
import { escapeHtml } from "../format";
import {
  answerCallbackQuery,
  downloadTelegramFile,
  editMessageText,
  sendChatAction,
  sendMessage,
  sendMessageGetId,
  type TelegramMessage,
} from "../telegram";
import type { ImportItem, ImportSource, UserRow } from "../types";
import { normalizeText } from "../parser/rules";
import { nextDueFor, normalizeDaysOfMonth } from "../recurrence";
import { expandId, shortId } from "../shortid";
import type { Frequency } from "../types";
import { cancelImportBatch, confirmImportBatch, createImportBatch, getImportBatch } from "./batches";
import { extractImportItems, extractRecurringItems, isRecurringRequest, type RecurringImportItem } from "./extract";
import { spreadsheetToText } from "./files";
import { friendlyImportError } from "./friendly";
import { formatImportPreview } from "./presentation";
import {
  cancelRecurringImportBatch,
  confirmRecurringImportBatch,
  createRecurringImportBatch,
  formatRecurringImportPreview,
} from "./recurring";

const MAX_TELEGRAM_FILE_BYTES = 19 * 1024 * 1024;

type MediaPlan =
  | { kind: "audio"; source: ImportSource; fileId: string; fileSize?: number; mimeType: string; filename: string }
  | { kind: "image"; source: ImportSource; fileId: string; fileSize?: number; mimeType: string; filename: string }
  | { kind: "file"; source: ImportSource; fileId: string; fileSize?: number; filename: string };

function planMedia(msg: TelegramMessage): MediaPlan | null {
  const voice = msg.voice;
  if (voice?.file_id) {
    return {
      kind: "audio",
      source: "telegram_audio",
      fileId: voice.file_id,
      fileSize: voice.file_size,
      mimeType: voice.mime_type || "audio/ogg",
      filename: "nota-de-voz.ogg",
    };
  }
  const audio = msg.audio;
  if (audio?.file_id) {
    return {
      kind: "audio",
      source: "telegram_audio",
      fileId: audio.file_id,
      fileSize: audio.file_size,
      mimeType: audio.mime_type || "audio/mpeg",
      filename: audio.file_name || "audio",
    };
  }
  const photo = msg.photo?.length ? msg.photo[msg.photo.length - 1] : null;
  if (photo?.file_id) {
    return {
      kind: "image",
      source: "telegram_photo",
      fileId: photo.file_id,
      fileSize: photo.file_size,
      mimeType: "image/jpeg",
      filename: "foto.jpg",
    };
  }
  const doc = msg.document;
  if (doc?.file_id) {
    const filename = doc.file_name || "archivo";
    if (doc.mime_type?.startsWith("image/")) {
      return {
        kind: "image",
        source: "telegram_photo",
        fileId: doc.file_id,
        fileSize: doc.file_size,
        mimeType: doc.mime_type,
        filename,
      };
    }
    if (doc.mime_type?.startsWith("audio/")) {
      return {
        kind: "audio",
        source: "telegram_audio",
        fileId: doc.file_id,
        fileSize: doc.file_size,
        mimeType: doc.mime_type,
        filename,
      };
    }
    return { kind: "file", source: "telegram_file", fileId: doc.file_id, fileSize: doc.file_size, filename };
  }
  return null;
}

async function editOrSend(chatId: number, messageId: number, text: string, keyboard = mainMenu()): Promise<void> {
  try {
    await editMessageText(chatId, messageId, text, { reply_markup: { inline_keyboard: keyboard } });
  } catch {
    await sendMessage(chatId, text, { reply_markup: { inline_keyboard: keyboard } });
  }
}

/** Procesa una nota de voz, foto o documento enviado por Telegram hasta dejarlo listo para confirmar. */
export async function handleImportMedia(user: UserRow, chatId: number, msg: TelegramMessage): Promise<void> {
  const plan = planMedia(msg);
  if (!plan) return;

  if (!env.geminiApiKey()) {
    console.error("[imports/telegram] GEMINI_API_KEY no está configurada");
    await sendMessage(chatId, "📥 El importador no está disponible en este momento. Inténtalo más tarde.");
    return;
  }
  const settings = mergeSettings(user.settings);
  if (!settings.llm_enabled) {
    await sendMessage(
      chatId,
      "📥 Para importar audios, fotos o archivos necesito el asistente IA activado. Puedes activarlo en <b>⚙️ Ajustes → 🤖 IA</b>.",
      { reply_markup: { inline_keyboard: [[{ text: "⚙️ Ir a Ajustes", callback_data: "menu:ajustes" }]] } },
    );
    return;
  }
  if (plan.fileSize && plan.fileSize > MAX_TELEGRAM_FILE_BYTES) {
    await sendMessage(chatId, "El archivo es demasiado grande (máximo 20 MB).");
    return;
  }

  const label =
    plan.kind === "audio" ? "nota de voz" : plan.kind === "image" ? "foto" : "archivo";
  const ackId = await sendMessageGetId(chatId, `📥 Procesando tu ${label}…`);

  try {
    await sendChatAction(chatId, "typing");
    const { buffer } = await downloadTelegramFile(plan.fileId);
    if (buffer.length > MAX_TELEGRAM_FILE_BYTES) {
      await editOrSend(chatId, ackId, "El archivo es demasiado grande (máximo 20 MB).");
      return;
    }

    const hint = msg.caption || null;
    const recurringRequest = isRecurringRequest(hint);

    const runExtraction = async <T>(extract: (input: Parameters<typeof extractImportItems>[0]) => Promise<T[]>): Promise<T[]> => {
      if (plan.kind === "file") {
        const text = await spreadsheetToText(plan.filename, buffer);
        return extract({
          userId: user.id,
          firstName: user.first_name,
          kind: "text",
          text,
          filename: plan.filename,
          hint,
        });
      }
      if (plan.kind === "image") {
        return extract({
          userId: user.id,
          firstName: user.first_name,
          kind: "image",
          base64: buffer.toString("base64"),
          mimeType: plan.mimeType,
          filename: plan.filename,
          hint,
        });
      }
      return extract({
        userId: user.id,
        firstName: user.first_name,
        kind: "audio",
        base64: buffer.toString("base64"),
        mimeType: plan.mimeType,
        filename: plan.filename,
        hint,
      });
    };

    if (recurringRequest) {
      const recurringItems = await runExtraction(extractRecurringItems);
      if (!recurringItems.length) {
        await editOrSend(
          chatId,
          ackId,
          `No encontré conceptos recurrentes claros en tu ${label} con esas instrucciones. Prueba con un contenido más claro.`,
        );
        return;
      }
      const recurringBatch = await createRecurringImportBatch(user.id, plan.source, plan.filename, recurringItems);
      const token = shortId(recurringBatch.id);
      const preview = formatRecurringImportPreview(plan.source, plan.filename, recurringItems);
      await editOrSend(chatId, ackId, preview, [
        [
          { text: `🔁 Crear ${recurringItems.length} recurrente(s)`, callback_data: `rim:confirm:${token}` },
          { text: "❌ Cancelar", callback_data: `rim:cancel:${token}` },
        ],
      ]);
      return;
    }

    const items = await runExtraction(extractImportItems);
    if (!items.length) {
      await editOrSend(
        chatId,
        ackId,
        `No encontré movimientos claros en tu ${label}. Prueba de nuevo con un contenido más claro o registra el movimiento escribiéndolo.`,
      );
      return;
    }

    const batch = await createImportBatch(user.id, plan.source, plan.filename, items);
    const preview = formatImportPreview(plan.source, plan.filename, items);
    await editOrSend(chatId, ackId, preview, [
      [
        { text: `✅ Confirmar (${items.length})`, callback_data: `import:confirm:${batch.id}` },
        { text: "❌ Cancelar", callback_data: `import:cancel:${batch.id}` },
      ],
      [{ text: "🔁 Guardar como recurrentes", callback_data: `import:recurring:${batch.id}` }],
    ]);
  } catch (err) {
    console.error("[imports/telegram]", err);
    await editOrSend(chatId, ackId, escapeHtml(friendlyImportError(err)));
  }
}

/** Botones ✅ Confirmar / ❌ Cancelar de una importación pendiente. */
export async function handleImportCallback(
  userId: number,
  chatId: number,
  messageId: number,
  callbackQueryId: string,
  action: string,
  batchId: string,
): Promise<void> {
  if (!/^[0-9a-f-]{36}$/i.test(batchId)) {
    await answerCallbackQuery(callbackQueryId, "Enlace inválido");
    return;
  }
  if (action === "confirm") {
    await answerCallbackQuery(callbackQueryId, "Importando…");
    try {
      const result = await confirmImportBatch(userId, batchId);
      if (result.status === "ok") {
        await editOrSend(
          chatId,
          messageId,
          `✅ <b>Importación confirmada</b>\nSe agregaron ${result.inserted ?? 0} movimiento(s) a tu cuenta.`,
        );
      } else if (result.status === "already_confirmed") {
        await editOrSend(chatId, messageId, "✅ Esta importación ya había sido confirmada.");
      } else if (result.status === "cancelled") {
        await editOrSend(chatId, messageId, "❌ Esta importación fue cancelada; no se guardó nada.");
      } else {
        await editOrSend(chatId, messageId, "No encontré esa importación.");
      }
    } catch (err) {
      console.error("[imports/telegram] confirmar", err);
      await editOrSend(chatId, messageId, escapeHtml(friendlyImportError(err)));
    }
    return;
  }

  if (action === "cancel") {
    await answerCallbackQuery(callbackQueryId, "Cancelada");
    try {
      const result = await cancelImportBatch(userId, batchId);
      if (result.status === "cancelled") {
        await editOrSend(chatId, messageId, "❌ Importación cancelada. No se guardó nada.");
      } else {
        await editOrSend(chatId, messageId, "Esta importación ya fue procesada.");
      }
    } catch (err) {
      console.error("[imports/telegram] cancelar", err);
      await editOrSend(chatId, messageId, escapeHtml(friendlyImportError(err)));
    }
    return;
  }

  if (action === "recurring") {
    await answerCallbackQuery(callbackQueryId, "Preparando recurrentes…");
    try {
      const previous = await getImportBatch(userId, batchId);
      if (!previous || previous.status !== "pending") {
        await editOrSend(chatId, messageId, "Esta importación ya fue procesada.");
        return;
      }
      const frequency: Frequency = "monthly";
      const groupedRecurring = new Map<string, RecurringImportItem>();
      for (const item of previous.items) {
        const rawDay = Math.min(28, Math.max(1, Number(item.occurred_on.slice(8, 10)) || 1));
        const key = `${normalizeText(item.description)}|${item.type}|${item.amount}`;
        const existing = groupedRecurring.get(key);
        if (existing) {
          const mergedDays = normalizeDaysOfMonth([...(existing.days_of_month ?? []), rawDay]);
          existing.days_of_month = mergedDays;
          existing.day_of_month = mergedDays[0];
          existing.next_due = nextDueFor(frequency, mergedDays);
          if (item.warning) {
            existing.warning = existing.warning ? `${existing.warning} · ${item.warning}` : item.warning;
          }
          continue;
        }
        groupedRecurring.set(key, {
          type: item.type,
          name: item.description,
          amount: item.amount,
          day_of_month: rawDay,
          days_of_month: [rawDay],
          frequency,
          next_due: nextDueFor(frequency, [rawDay]),
          category_id: item.category_id,
          category_name: item.category_name,
          account_id: item.account_id,
          account_name: item.account_name,
          warning: item.warning ?? null,
        });
      }
      const recurringItems: RecurringImportItem[] = Array.from(groupedRecurring.values());
      await cancelImportBatch(userId, batchId);
      const recurringBatch = await createRecurringImportBatch(userId, previous.source, previous.filename, recurringItems);
      const token = shortId(recurringBatch.id);
      const preview = formatRecurringImportPreview(previous.source, previous.filename, recurringItems);
      await editOrSend(chatId, messageId, preview, [
        [
          { text: `🔁 Crear ${recurringItems.length} recurrente(s)`, callback_data: `rim:confirm:${token}` },
          { text: "❌ Cancelar", callback_data: `rim:cancel:${token}` },
        ],
      ]);
    } catch (err) {
      console.error("[imports/telegram] convertir a recurrentes", err);
      await editOrSend(chatId, messageId, escapeHtml(friendlyImportError(err)));
    }
  }
}

/** Botones de confirmación de una importación de conceptos recurrentes. */
export async function handleRecurringImportCallback(
  userId: number,
  chatId: number,
  messageId: number,
  callbackQueryId: string,
  action: string,
  token: string,
): Promise<void> {
  const batchId = expandId(token);
  if (!batchId) {
    await answerCallbackQuery(callbackQueryId, "Enlace inválido");
    return;
  }

  if (action === "confirm") {
    await answerCallbackQuery(callbackQueryId, "Creando recurrentes…");
    try {
      const result = await confirmRecurringImportBatch(userId, batchId);
      if (result.status === "ok") {
        await editOrSend(
          chatId,
          messageId,
          `✅ <b>Recurrentes creados</b>\nSe crearon ${result.created ?? 0} regla(s) recurrente(s). Te avisaré cuando llegue cada pago.`,
        );
      } else if (result.status === "already_confirmed") {
        await editOrSend(chatId, messageId, "✅ Estos recurrentes ya habían sido creados.");
      } else if (result.status === "cancelled") {
        await editOrSend(chatId, messageId, "❌ Esta importación fue cancelada; no se creó nada.");
      } else if (result.status === "expired") {
        await editOrSend(chatId, messageId, "Esta importación expiró. Vuelve a enviar el contenido.");
      } else {
        await editOrSend(chatId, messageId, "No encontré esa importación.");
      }
    } catch (err) {
      console.error("[imports/telegram] confirmar recurrentes", err);
      await editOrSend(chatId, messageId, escapeHtml(friendlyImportError(err)));
    }
    return;
  }

  if (action === "cancel") {
    await answerCallbackQuery(callbackQueryId, "Cancelada");
    try {
      const result = await cancelRecurringImportBatch(userId, batchId);
      if (result.status === "cancelled") {
        await editOrSend(chatId, messageId, "❌ Importación de recurrentes cancelada. No se creó nada.");
      } else {
        await editOrSend(chatId, messageId, "Esta importación ya fue procesada.");
      }
    } catch (err) {
      console.error("[imports/telegram] cancelar recurrentes", err);
      await editOrSend(chatId, messageId, escapeHtml(friendlyImportError(err)));
    }
  }
}
