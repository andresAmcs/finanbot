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
import { cancelImportBatch, confirmImportBatch, createImportBatch } from "./batches";
import { extractImportItems } from "./extract";
import { spreadsheetToText } from "./files";
import { friendlyImportError } from "./friendly";
import { formatImportPreview } from "./presentation";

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

    let items: ImportItem[];
    const hint = msg.caption || null;
    if (plan.kind === "file") {
      const text = await spreadsheetToText(plan.filename, buffer);
      items = await extractImportItems({
        userId: user.id,
        firstName: user.first_name,
        kind: "text",
        text,
        filename: plan.filename,
        hint,
      });
    } else if (plan.kind === "image") {
      items = await extractImportItems({
        userId: user.id,
        firstName: user.first_name,
        kind: "image",
        base64: buffer.toString("base64"),
        mimeType: plan.mimeType,
        filename: plan.filename,
        hint,
      });
    } else {
      items = await extractImportItems({
        userId: user.id,
        firstName: user.first_name,
        kind: "audio",
        base64: buffer.toString("base64"),
        mimeType: plan.mimeType,
        filename: plan.filename,
        hint,
      });
    }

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
  }
}
