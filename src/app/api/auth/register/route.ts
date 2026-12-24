import { NextResponse } from "next/server";
import { z } from "zod";
import { setSessionCookie } from "@/lib/auth";
import { clearAuthAttempts, clientKey, consumeAuthAttempt } from "@/lib/rate-limit";
import { createWebAccount } from "@/lib/web-auth";

const RegisterSchema = z.object({
  email: z.string().email("Correo inválido").max(160),
  password: z.string().min(8, "La contraseña debe tener al menos 8 caracteres").max(128),
  name: z.string().trim().max(60).optional(),
});

export async function POST(request: Request) {
  const key = `register:${clientKey(request)}`;
  if (!(await consumeAuthAttempt(key, 10))) {
    return NextResponse.json(
      { ok: false, error: "Demasiados registros desde esta red. Inténtalo de nuevo en unos minutos." },
      { status: 429 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Solicitud inválida" }, { status: 400 });
  }
  const parsed = RegisterSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.issues[0]?.message || "Datos inválidos" },
      { status: 400 },
    );
  }

  try {
    const account = await createWebAccount(parsed.data.email, parsed.data.password, parsed.data.name);
    await clearAuthAttempts(key);
    const res = NextResponse.json({ ok: true, ...account });
    setSessionCookie(res, account.userId);
    return res;
  } catch (err) {
    const message = err instanceof Error ? err.message : "No se pudo crear la cuenta";
    const status = message.includes("Ya existe") ? 409 : 400;
    console.error("[auth/register]", err);
    return NextResponse.json({ ok: false, error: message }, { status });
  }
}
