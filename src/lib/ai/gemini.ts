import { env } from "../env";

export class GeminiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "GeminiError";
    this.status = status;
  }
}

export interface GeminiGenerateInput {
  prompt: string;
  system?: string;
  temperature?: number;
  maxOutputTokens?: number;
  timeoutMs?: number;
  responseMimeType?: string;
}

/** Llama a Gemini (generateContent) y devuelve el texto de la respuesta. */
export async function geminiGenerate(input: GeminiGenerateInput): Promise<string> {
  const apiKey = env.geminiApiKey();
  if (!apiKey) throw new GeminiError("Falta configurar GEMINI_API_KEY", 0);

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(env.geminiModel())}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const body: Record<string, unknown> = {
    contents: [{ role: "user", parts: [{ text: input.prompt }] }],
    generationConfig: {
      temperature: input.temperature ?? 0.4,
      maxOutputTokens: input.maxOutputTokens ?? 1024,
      ...(input.responseMimeType ? { responseMimeType: input.responseMimeType } : {}),
    },
  };
  if (input.system) {
    body.systemInstruction = { parts: [{ text: input.system }] };
  }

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
    throw new GeminiError(detail, res.status);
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
    throw new GeminiError(reason ? `Respuesta bloqueada (${reason})` : "Respuesta vacía de Gemini", 0);
  }
  return text;
}
