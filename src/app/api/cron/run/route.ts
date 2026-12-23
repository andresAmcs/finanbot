import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { runJobs } from "@/lib/jobs/run";

export const maxDuration = 60;

async function authorize(request: Request): Promise<boolean> {
  const secret = env.cronSecret();
  if (!secret) return false;
  const auth = request.headers.get("authorization") || "";
  return auth === `Bearer ${secret}`;
}

async function handler(request: Request) {
  if (!(await authorize(request))) {
    return NextResponse.json({ ok: false, error: "No autorizado" }, { status: 401 });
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
