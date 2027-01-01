import { NextResponse } from "next/server";
import { isErrorResponse, requireApiUser } from "@/lib/api";
import { env } from "@/lib/env";
import { createImportBatch } from "@/lib/imports/batches";
import { extractImportItems, extractRecurringItems, isRecurringRequest } from "@/lib/imports/extract";
import { spreadsheetToText } from "@/lib/imports/files";
import { friendlyImportError } from "@/lib/imports/friendly";
import { createRecurringImportBatch, summarizeRecurringImport } from "@/lib/imports/recurring";
import { consumeAuthAttempt } from "@/lib/rate-limit";
import { getUser } from "@/lib/repo";

export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

export async function POST(request: Request) {
  const auth = await requireApiUser();
  if (isErrorResponse(auth)) return auth;

  if (!(await consumeAuthAttempt(`import:${auth}`, 20, 60 * 60))) {
    return NextResponse.json(
      { ok: false, error: "Demasiadas importaciones seguidas. Inténtalo de nuevo más tarde." },
      { status: 429 },
    );
  }

  try {
    const user = await getUser(auth);
    if (!user) return NextResponse.json({ ok: false, error: "Sesión no válida" }, { status: 401 });
    if (!env.geminiApiKey()) {
      console.error("[api/imports] GEMINI_API_KEY no está configurada");
      return NextResponse.json(
        { ok: false, error: "El importador no está disponible en este momento. Inténtalo más tarde." },
        { status: 503 },
      );
    }
    if (!user.settings.llm_enabled) {
      return NextResponse.json(
        { ok: false, error: "Activa el asistente IA en Ajustes para importar archivos o fotos." },
        { status: 403 },
      );
    }

    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return NextResponse.json({ ok: false, error: "Solicitud inválida." }, { status: 400 });
    }
    const file = form.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ ok: false, error: "Selecciona un archivo o foto." }, { status: 400 });
    }
    if (file.size === 0) {
      return NextResponse.json({ ok: false, error: "El archivo está vacío." }, { status: 400 });
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      return NextResponse.json(
        { ok: false, error: "El archivo es demasiado grande (máximo 4 MB). Si es una foto, prueba con una más liviana." },
        { status: 413 },
      );
    }

    const hintRaw = form.get("hint");
    const hint = typeof hintRaw === "string" && hintRaw.trim() ? hintRaw.trim().slice(0, 500) : null;
    const buffer = Buffer.from(await file.arrayBuffer());
    const isImage = (file.type || "").startsWith("image/");
    const filename = file.name || (isImage ? "foto.jpg" : "archivo");
    const recurringRequest = isRecurringRequest(hint);

    if (recurringRequest) {
      const recurringItems = isImage
        ? await extractRecurringItems({
            userId: user.id,
            firstName: user.first_name,
            kind: "image",
            base64: buffer.toString("base64"),
            mimeType: file.type || "image/jpeg",
            filename,
            hint,
          })
        : await extractRecurringItems({
            userId: user.id,
            firstName: user.first_name,
            kind: "text",
            text: await spreadsheetToText(filename, buffer),
            filename,
            hint,
          });
      if (!recurringItems.length) {
        return NextResponse.json(
          {
            ok: false,
            error: "No encontré conceptos recurrentes claros con esas instrucciones. Prueba con un contenido más claro.",
          },
          { status: 422 },
        );
      }
      const batch = await createRecurringImportBatch(
        user.id,
        isImage ? "web_photo" : "web_file",
        filename,
        recurringItems,
      );
      return NextResponse.json({
        ok: true,
        batch: {
          id: batch.id,
          kind: "recurring",
          source: isImage ? "web_photo" : "web_file",
          filename,
          items: batch.items,
          summary: summarizeRecurringImport(batch.items),
        },
      });
    }

    const items = isImage
      ? await extractImportItems({
          userId: user.id,
          firstName: user.first_name,
          kind: "image",
          base64: buffer.toString("base64"),
          mimeType: file.type || "image/jpeg",
          filename,
          hint,
        })
      : await extractImportItems({
          userId: user.id,
          firstName: user.first_name,
          kind: "text",
          text: await spreadsheetToText(filename, buffer),
          filename,
          hint,
        });

    if (!items.length) {
      return NextResponse.json(
        { ok: false, error: "No encontré movimientos claros en el contenido. Prueba con otro archivo o una foto más nítida." },
        { status: 422 },
      );
    }

    const batch = await createImportBatch(user.id, isImage ? "web_photo" : "web_file", filename, items);
    return NextResponse.json({
      ok: true,
      batch: {
        id: batch.id,
        kind: "one-off",
        source: batch.source,
        filename: batch.filename,
        items: batch.items,
        summary: batch.summary,
      },
    });
  } catch (err) {
    console.error("[api/imports]", err);
    return NextResponse.json({ ok: false, error: friendlyImportError(err) }, { status: 400 });
  }
}
