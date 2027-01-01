import { NextResponse } from "next/server";
import { z } from "zod";
import { generateFinanceAnswer, type FinanceChatTurn } from "@/lib/ai/finance-chat";
import { GeminiError } from "@/lib/ai/gemini";
import { isErrorResponse, requireApiUser } from "@/lib/api";
import { mergeSettings } from "@/lib/defaults";
import { env } from "@/lib/env";
import { consumeAuthAttempt } from "@/lib/rate-limit";
import { getUser } from "@/lib/repo";
import { db } from "@/lib/supabase";

export const runtime = "nodejs";
export const maxDuration = 60;

const MessageSchema = z.object({
  message: z
    .string()
    .trim()
    .min(1, "Escribe un mensaje para Lukitas.")
    .max(2000, "El mensaje es demasiado largo (máximo 2000 caracteres)."),
});

export interface LukitasMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  created_at: string;
}

function isMissing(error: { code?: string } | null | undefined): boolean {
  return Boolean(error && (error.code === "42P01" || error.code === "PGRST205"));
}

async function loadMessages(userId: number, limit = 100): Promise<LukitasMessage[]> {
  const { data, error } = await db()
    .from("lukitas_messages")
    .select("id, role, content, created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) {
    if (isMissing(error)) return [];
    throw error;
  }
  return ((data || []) as LukitasMessage[]).reverse();
}

async function saveExchange(userId: number, userContent: string, assistantContent: string): Promise<void> {
  const { error } = await db().from("lukitas_messages").insert([
    { user_id: userId, role: "user", content: userContent },
    { user_id: userId, role: "assistant", content: assistantContent },
  ]);
  if (error && !isMissing(error)) {
    console.error("[api/lukitas] No se pudo guardar el historial:", error);
  }
}

export async function GET() {
  const auth = await requireApiUser();
  if (isErrorResponse(auth)) return auth;
  try {
    const user = await getUser(auth);
    if (!user) return NextResponse.json({ ok: false, error: "Sesión no válida" }, { status: 401 });
    const [messages, settings] = [await loadMessages(auth), mergeSettings(user.settings)];
    const enabled = Boolean(settings.llm_enabled && env.geminiApiKey());
    return NextResponse.json({ ok: true, messages, enabled });
  } catch (err) {
    console.error("[api/lukitas GET]", err);
    return NextResponse.json(
      { ok: false, error: "No se pudo cargar la conversación con Lukitas." },
      { status: 400 },
    );
  }
}

export async function POST(request: Request) {
  const auth = await requireApiUser();
  if (isErrorResponse(auth)) return auth;

  if (!(await consumeAuthAttempt(`lukitas:${auth}`, 120, 60 * 60))) {
    return NextResponse.json(
      { ok: false, error: "Demasiados mensajes seguidos. Inténtalo de nuevo en unos minutos." },
      { status: 429 },
    );
  }

  let content: string;
  try {
    content = MessageSchema.parse(await request.json()).message;
  } catch (err) {
    const message = err instanceof z.ZodError ? err.issues[0]?.message : "Solicitud inválida.";
    return NextResponse.json({ ok: false, error: message || "Solicitud inválida." }, { status: 400 });
  }

  try {
    const user = await getUser(auth);
    if (!user) return NextResponse.json({ ok: false, error: "Sesión no válida" }, { status: 401 });

    const settings = mergeSettings(user.settings);
    if (!env.geminiApiKey()) {
      console.error("[api/lukitas] GEMINI_API_KEY no está configurada");
      return NextResponse.json(
        { ok: false, error: "Lukitas no está disponible en este momento. Inténtalo más tarde." },
        { status: 503 },
      );
    }
    if (!settings.llm_enabled) {
      return NextResponse.json(
        { ok: false, error: "Lukitas está desactivada. Actívala en Ajustes → Asistente IA." },
        { status: 403 },
      );
    }

    const messages = await loadMessages(auth, 20);
    const history: FinanceChatTurn[] = messages.map((m) => ({ role: m.role, content: m.content }));
    const reply = await generateFinanceAnswer(user, content, history);
    await saveExchange(auth, content, reply);

    return NextResponse.json({ ok: true, reply });
  } catch (err) {
    console.error(
      "[api/lukitas POST]",
      err instanceof GeminiError ? `Gemini ${err.status}: ${err.message}` : err,
    );
    const message =
      err instanceof GeminiError && err.status === 429
        ? "Estoy recibiendo muchas consultas ahora mismo. Inténtalo de nuevo en un minuto."
        : "Lukitas no pudo responder en este momento. Inténtalo de nuevo en un rato.";
    const status =
      err instanceof GeminiError && err.status === 400
        ? 503
        : err instanceof GeminiError && err.status === 429
          ? 429
          : 502;
    return NextResponse.json({ ok: false, error: message }, { status });
  }
}

export async function DELETE() {
  const auth = await requireApiUser();
  if (isErrorResponse(auth)) return auth;
  try {
    const { error } = await db().from("lukitas_messages").delete().eq("user_id", auth);
    if (error && !isMissing(error)) throw error;
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[api/lukitas DELETE]", err);
    return NextResponse.json(
      { ok: false, error: "No se pudo borrar la conversación. Inténtalo de nuevo." },
      { status: 400 },
    );
  }
}
