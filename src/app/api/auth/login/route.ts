import { NextResponse } from "next/server";
import { z } from "zod";
import { setSessionCookie } from "@/lib/auth";
import { clearAuthAttempts, clientKey, consumeAuthAttempt } from "@/lib/rate-limit";
import { findWebAccountByEmail, verifyPassword } from "@/lib/web-auth";

const LoginSchema = z.object({
  email: z.string().email("Correo inválido"),
  password: z.string().min(1),
});

export async function POST(request: Request) {
  const key = `login:${clientKey(request)}`;
  if (!(await consumeAuthAttempt(key, 10))) {
    return NextResponse.json(
      { ok: false, error: "Demasiados intentos. Inténtalo de nuevo en unos minutos." },
      { status: 429 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Solicitud inválida" }, { status: 400 });
  }
  const parsed = LoginSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "Correo o contraseña inválidos" }, { status: 400 });
  }

  try {
    const account = await findWebAccountByEmail(parsed.data.email);
    if (!account || !(await verifyPassword(parsed.data.password, account.password_hash))) {
      return NextResponse.json({ ok: false, error: "Correo o contraseña incorrectos" }, { status: 401 });
    }
    await clearAuthAttempts(key);
    const res = NextResponse.json({ ok: true, userId: account.user_id, email: account.email });
    setSessionCookie(res, account.user_id);
    return res;
  } catch (err) {
    console.error("[auth/login]", err);
    return NextResponse.json({ ok: false, error: "No se pudo iniciar sesión" }, { status: 500 });
  }
}
