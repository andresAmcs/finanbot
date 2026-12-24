import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { runJobs } from "@/lib/jobs/run";

export const maxDuration = 60;

function authorize(request: Request): boolean {
  const secret = env.cronSecret();
  if (!secret) return false;
  const auth = request.headers.get("authorization")?.trim() || "";
  const match = /^Bearer\s+(\S+)$/i.exec(auth);
  if (!match) return false;
  const expected = Buffer.from(secret);
  const received = Buffer.from(match[1]);
  return expected.length === received.length && timingSafeEqual(expected, received);
}

async function handler(request: Request) {
  if (!authorize(request)) {
    return NextResponse.json(
      { ok: false, error: "No autorizado: envía el encabezado Authorization: Bearer <CRON_SECRET>" },
      { status: 401 },
    );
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
