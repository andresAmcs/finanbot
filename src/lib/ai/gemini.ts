import { env } from "../env";

export class GeminiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "GeminiError";
    this.status = status;
  }
}

export interface GeminiInlineData {
  mimeType: string;
  /** Contenido en base64 (sin prefijo data:). */
  data: string;
}

export interface GeminiHistoryTurn {
  role: "user" | "model";
  text: string;
}

export interface GeminiGenerateInput {
  prompt: string;
  system?: string;
  temperature?: number;
  maxOutputTokens?: number;
  timeoutMs?: number;
  responseMimeType?: string;
  attachments?: GeminiInlineData[];
  history?: GeminiHistoryTurn[];
}

// Modelos retirados -> reemplazo recomendado por Google (capa gratuita).
const LEGACY_MODEL_MAP: Record<string, string> = {
  "gemini-2.5-flash": "gemini-3.5-flash-lite",
  "gemini-2.5-pro": "gemini-3.8-flash",
  "gemini-2.0-flash": "gemini-3.6-flash",
  "gemini-2.0-flash-lite": "gemini-3.5-flash-lite",
};
const FALLBACK_MODELS = ["gemini-3.5-flash-lite", "gemini-3.6-flash", "gemini-3.8-flash"];

/** Lista ordenada de modelos a intentar: configurado (o su reemplazo) y alternativas vigentes. */
export function geminiModelCandidates(configured: string): string[] {
  const mapped = LEGACY_MODEL_MAP[configured] ?? configured;
  const candidates = [mapped, ...FALLBACK_MODELS].filter(Boolean);
  return Array.from(new Set(candidates));
}

function isModelUnavailable(status: number, detail: string): boolean {
  return status === 404 || (status === 400 && /not found|not supported|unsupported/i.test(detail));
}

/** Llama a Gemini (generateContent) y devuelve el texto de la respuesta. */
export async function geminiGenerate(input: GeminiGenerateInput): Promise<string> {
  const apiKey = env.geminiApiKey();
  if (!apiKey) throw new GeminiError("Falta configurar GEMINI_API_KEY", 0);

  const parts = [
    ...(input.attachments ?? []).map((attachment) => ({
      inline_data: { mime_type: attachment.mimeType, data: attachment.data },
    })),
    { text: input.prompt },
  ];
  const historyContents = (input.history ?? []).map((turn) => ({
    role: turn.role,
    parts: [{ text: turn.text }],
  }));
  const body: Record<string, unknown> = {
    contents: [...historyContents, { role: "user", parts }],
    generationConfig: {
      temperature: input.temperature ?? 0.4,
      maxOutputTokens: input.maxOutputTokens ?? 1024,
      ...(input.responseMimeType ? { responseMimeType: input.responseMimeType } : {}),
    },
  };
  if (input.system) {
    body.systemInstruction = { parts: [{ text: input.system }] };
  }

  const candidates = geminiModelCandidates(env.geminiModel());
  let lastError = new GeminiError("No hay modelos disponibles", 0);

  for (let i = 0; i < candidates.length; i++) {
    const model = candidates[i];
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

    let res: Response;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(input.timeoutMs ?? 20_000),
      });
    } catch (err) {
      throw new GeminiError(err instanceof Error ? err.message : "Error de red", 0);
    }

    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const payload = (await res.json()) as { error?: { message?: string } };
        if (payload.error?.message) detail = payload.error.message;
      } catch {
        // El cuerpo de error no era JSON; se conserva el código HTTP.
      }
      lastError = new GeminiError(detail, res.status);
      if (isModelUnavailable(res.status, detail) && i < candidates.length - 1) {
        console.warn(`[gemini] Modelo "${model}" no disponible (${res.status}); probando "${candidates[i + 1]}"`);
        continue;
      }
      throw lastError;
    }

    const payload = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
      promptFeedback?: { blockReason?: string };
    };
    const parts = payload.candidates?.[0]?.content?.parts ?? [];
    const text = parts
      .filter((part) => !part.thought)
      .map((part) => part.text ?? "")
      .join("")
      .trim();
    if (!text) {
      const reason = payload.promptFeedback?.blockReason;
      lastError = new GeminiError(reason ? `Respuesta bloqueada (${reason})` : "Respuesta vacía de Gemini", 0);
      throw lastError;
    }
    return text;
  }

  throw lastError;
}
