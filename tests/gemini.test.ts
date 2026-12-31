import assert from "node:assert/strict";
import { test } from "node:test";
import { geminiGenerate, GeminiError, geminiModelCandidates } from "../src/lib/ai/gemini";
import { DEFAULT_GEMINI_MODEL, normalizeGeminiModel } from "../src/lib/env";

test("normaliza el nombre del modelo de Gemini", () => {
  assert.equal(normalizeGeminiModel("  gemini-3.5-flash-lite  "), "gemini-3.5-flash-lite");
  assert.equal(normalizeGeminiModel('"gemini-2.5-flash"'), "gemini-2.5-flash");
  assert.equal(normalizeGeminiModel("models/gemini-3.6-flash"), "gemini-3.6-flash");
  assert.equal(normalizeGeminiModel(""), DEFAULT_GEMINI_MODEL);
});

test("mapea modelos retirados a su reemplazo vigente", () => {
  assert.equal(geminiModelCandidates("gemini-2.5-flash")[0], "gemini-3.5-flash-lite");
  assert.equal(geminiModelCandidates("gemini-3.6-flash")[0], "gemini-3.6-flash");
  const candidates = geminiModelCandidates("gemini-3.6-flash");
  assert.ok(candidates.includes("gemini-3.5-flash-lite"));
  assert.equal(new Set(candidates).size, candidates.length);
});

test("reintenta con otro modelo cuando Gemini responde 404", async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  const prevModel = process.env.GEMINI_MODEL;
  const prevFetch = globalThis.fetch;
  const called: string[] = [];
  process.env.GEMINI_API_KEY = "clave-de-prueba";
  process.env.GEMINI_MODEL = "modelo-inexistente";
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    const model = decodeURIComponent(url.match(/models\/([^:]+):generateContent/)?.[1] || "");
    called.push(model);
    if (model === "modelo-inexistente" || model === "gemini-3.5-flash-lite") {
      return new Response(JSON.stringify({ error: { message: "models/... is not found" } }), {
        status: 404,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(
      JSON.stringify({ candidates: [{ content: { parts: [{ text: "respuesta ok" }] } }] }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;

  try {
    const answer = await geminiGenerate({ prompt: "hola" });
    assert.equal(answer, "respuesta ok");
    assert.deepEqual(called, ["modelo-inexistente", "gemini-3.5-flash-lite", "gemini-3.6-flash"]);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
    if (prevModel === undefined) delete process.env.GEMINI_MODEL;
    else process.env.GEMINI_MODEL = prevModel;
  }
});

test("propaga error amigable cuando todos los modelos fallan", async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  const prevFetch = globalThis.fetch;
  process.env.GEMINI_API_KEY = "clave-de-prueba";
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ error: { message: "quota exceeded" } }), {
      status: 429,
      headers: { "content-type": "application/json" },
    })) as typeof fetch;
  try {
    await assert.rejects(() => geminiGenerate({ prompt: "hola" }), (err: unknown) => {
      return err instanceof GeminiError && err.status === 429;
    });
  } finally {
    globalThis.fetch = prevFetch;
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
  }
});
