import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { runJobs } from "@/lib/jobs/run";

export const maxDuration = 60;

type AuthCheck =
  | { ok: true }
  | { ok: false; reason: "not_configured" | "missing_header" | "bad_scheme" | "mismatch"; receivedLength?: number };

function authorize(request: Request): AuthCheck {
  const secret = env.cronSecret();
  if (!secret) return { ok: false, reason: "not_configured" };
  const raw = request.headers.get("authorization");
  if (!raw) return { ok: false, reason: "missing_header" };
  const auth = raw.trim();
  const match = /^Bearer\s+(\S+)$/i.exec(auth);
  if (!match) return { ok: false, reason: "bad_scheme" };
  const expected = Buffer.from(secret);
  const received = Buffer.from(match[1]);
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) {
    return { ok: false, reason: "mismatch", receivedLength: received.length };
  }
  return { ok: true };
}

async function handler(request: Request) {
  const auth = authorize(request);
  if (!auth.ok) {
    let hint = "No autorizado: envía el encabezado Authorization: Bearer <CRON_SECRET>";
    if (auth.reason === "missing_header") {
      hint = "No autorizado: no llegó el encabezado Authorization. Configúralo en Advanced → Headers (Name: Authorization, Value: Bearer <CRON_SECRET>).";
    } else if (auth.reason === "bad_scheme") {
      hint = "No autorizado: el encabezado Authorization debe empezar por 'Bearer ' seguido del secreto.";
    } else if (auth.reason === "mismatch") {
      hint = `No autorizado: el secreto recibido no coincide con CRON_SECRET de Vercel (longitud recibida: ${auth.receivedLength}, esperada: ${env.cronSecret().length}).`;
    } else if (auth.reason === "not_configured") {
      hint = "No autorizado: CRON_SECRET no está definido en el servidor.";
    }
    const body: Record<string, unknown> = { ok: false, error: hint, reason: auth.reason };
    if (auth.reason === "mismatch") body.receivedLength = auth.receivedLength;
    return NextResponse.json(body, { status: 401 });
  }
  const results = await runJobs();
  return NextResponse.json({
    ok: true,
    ranAt: new Date().toISOString(),
    users: results.length,
    actions: results.flatMap((r) => r.actions),
  });
}

export const GET = handler;
export const POST = handler;
