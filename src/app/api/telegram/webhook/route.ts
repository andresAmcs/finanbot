import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { handleUpdate } from "@/lib/bot/handlers";
import { env } from "@/lib/env";
import type { TelegramUpdate } from "@/lib/telegram";

export const maxDuration = 60;

function validSecret(received: string | null): boolean {
  const expected = env.webhookSecret();
  if (!received) return false;
  const a = Buffer.from(received);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(request: Request) {
  const secret = request.headers.get("x-telegram-bot-api-secret-token");
  if (!validSecret(secret)) {
    return NextResponse.json({ ok: false, error: "Secreto de webhook inválido" }, { status: 401 });
  }
  let update: TelegramUpdate;
  try {
    update = (await request.json()) as TelegramUpdate;
  } catch {
    return NextResponse.json({ ok: false, error: "JSON inválido" }, { status: 400 });
  }
  try {
    await handleUpdate(update);
  } catch (err) {
    // Respondemos 200 para que Telegram no reenvíe el mismo update en bucle;
    // el error queda registrado en los logs de Vercel.
    console.error("[telegram/webhook]", err);
  }
  return NextResponse.json({ ok: true });
}
