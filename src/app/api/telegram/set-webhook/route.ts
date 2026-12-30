import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { registerCommands, registerWebhook, telegramApi } from "@/lib/telegram";

/** Llamar una vez tras el despliegue: POST con header x-setup-secret = APP_SECRET */
export async function POST(request: Request) {
  const received = request.headers.get("x-setup-secret") || "";
  const expected = env.appSecret();
  const a = Buffer.from(received);
  const b = Buffer.from(expected);
  if (!a.length || a.length !== b.length || !timingSafeEqual(a, b)) {
    return NextResponse.json({ ok: false, error: "No autorizado" }, { status: 401 });
  }
  const appUrl = env.appUrl();
  if (!appUrl) return NextResponse.json({ ok: false, error: "Falta NEXT_PUBLIC_APP_URL" }, { status: 400 });
  const webhookUrl = `${appUrl}/api/telegram/webhook`;
  await registerWebhook(webhookUrl, env.webhookSecret());
  let commandsRegistered = true;
  try {
    await registerCommands();
  } catch (err) {
    commandsRegistered = false;
    console.error("[telegram] No se pudo registrar el menú de comandos:", err);
  }
  const info = await telegramApi("getWebhookInfo", {});
  return NextResponse.json({ ok: true, url: webhookUrl, commandsRegistered, info });
}
