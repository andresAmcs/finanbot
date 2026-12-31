"use client";

import { PaperAirplaneIcon, WalletIcon } from "@heroicons/react/24/outline";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useModal } from "@/components/Modal";
import { ThemeToggle } from "@/components/Theme";

const BOT_USERNAME = process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME || "";
type Mode = "login" | "register" | "telegram";

export default function LoginPage() {
  const router = useRouter();
  const modal = useModal();
  const [mode, setMode] = useState<Mode>("login");
  const [code, setCode] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  async function post(url: string, body: Record<string, unknown>, successMessage?: string) {
    setBusy(true);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || "No se pudo iniciar sesión");
      if (successMessage) {
        await modal.alert({ title: "Cuenta creada", message: successMessage, tone: "success" });
      }
      router.push("/");
      router.refresh();
    } catch (err) {
      await modal.alert({
        title: "No se pudo iniciar sesión",
        message: err instanceof Error ? err.message : "Inténtalo de nuevo.",
        tone: "danger",
      });
      setBusy(false);
    }
  }

  const title =
    mode === "login" ? "Iniciar sesión" : mode === "register" ? "Crear cuenta" : "Entrar con Telegram";
  const subtitle =
    mode === "login"
      ? "Bienvenido de vuelta. Tus finanzas te esperan."
      : mode === "register"
        ? "Empieza a organizar tus finanzas hoy."
        : "Usa el código de 6 dígitos que te envía el bot.";

  return (
    <main className="auth-screen">
      <div className="absolute top-3 right-3 z-10">
        <ThemeToggle compact />
      </div>

      <div className="auth-card">
        <div className="flex flex-col items-center text-center mb-5">
          <div className="h-10 w-10 rounded-xl bg-accent-soft border border-line flex items-center justify-center mb-3">
            <WalletIcon className="h-5 w-5 text-accent" />
          </div>
          <h1 className="text-xl font-bold tracking-tight text-ink">{title}</h1>
          <p className="text-xs text-muted mt-1">{subtitle}</p>
        </div>

        {mode === "login" && (
          <>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void post("/api/auth/login", { email, password });
              }}
              className="space-y-3"
            >
              <div>
                <label className="label" htmlFor="email-login">Correo electrónico</label>
                <input
                  id="email-login"
                  className="input"
                  type="email"
                  autoComplete="email"
                  placeholder="tu@correo.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </div>
              <div>
                <label className="label" htmlFor="password-login">Contraseña</label>
                <input
                  id="password-login"
                  className="input"
                  type="password"
                  autoComplete="current-password"
                  placeholder="Tu contraseña"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              </div>
              <button className="btn btn-primary w-full py-2.5" disabled={busy || !email || !password}>
                {busy ? "Entrando…" : "Entrar al panel"}
              </button>
              <p className="text-[11px] text-muted text-center pt-1">
                ¿Primera vez aquí?{" "}
                <button
                  type="button"
                  className="font-semibold text-ink hover:text-accent"
                  onClick={() => setMode("register")}
                >
                  Crea una cuenta
                </button>
              </p>
            </form>

            <div className="my-4 flex items-center gap-2">
              <span className="h-px flex-1 bg-line" />
              <span className="text-[10px] uppercase tracking-wide text-faint">o</span>
              <span className="h-px flex-1 bg-line" />
            </div>

            <button type="button" className="btn btn-ghost w-full" onClick={() => setMode("telegram")}>
              <PaperAirplaneIcon className="h-3.5 w-3.5" />
              Entrar con código de Telegram
            </button>
          </>
        )}

        {mode === "register" && (
          <>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void post(
                  "/api/auth/register",
                  { email, password, name },
                  "Tu cuenta fue creada. En Ajustes → Vincular Telegram puedes unirla con tu bot cuando quieras.",
                );
              }}
              className="space-y-3"
            >
              <div>
                <label className="label" htmlFor="name-register">Nombre (opcional)</label>
                <input
                  id="name-register"
                  className="input"
                  autoComplete="name"
                  placeholder="Tu nombre"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
              <div>
                <label className="label" htmlFor="email-register">Correo electrónico</label>
                <input
                  id="email-register"
                  className="input"
                  type="email"
                  autoComplete="email"
                  placeholder="tu@correo.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </div>
              <div>
                <label className="label" htmlFor="password-register">Contraseña (mínimo 8 caracteres)</label>
                <input
                  id="password-register"
                  className="input"
                  type="password"
                  autoComplete="new-password"
                  minLength={8}
                  placeholder="Crea una contraseña segura"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              </div>
              <button className="btn btn-primary w-full py-2.5" disabled={busy || !email || password.length < 8}>
                {busy ? "Creando cuenta…" : "Crear cuenta y entrar"}
              </button>
              <p className="text-[11px] text-muted text-center pt-1">
                ¿Ya tienes cuenta?{" "}
                <button
                  type="button"
                  className="font-semibold text-ink hover:text-accent"
                  onClick={() => setMode("login")}
                >
                  Inicia sesión
                </button>
              </p>
            </form>

            <div className="my-4 flex items-center gap-2">
              <span className="h-px flex-1 bg-line" />
              <span className="text-[10px] uppercase tracking-wide text-faint">o</span>
              <span className="h-px flex-1 bg-line" />
            </div>

            <button type="button" className="btn btn-ghost w-full" onClick={() => setMode("telegram")}>
              <PaperAirplaneIcon className="h-3.5 w-3.5" />
              Entrar con código de Telegram
            </button>
          </>
        )}

        {mode === "telegram" && (
          <>
            <div className="text-left text-xs text-muted bg-elevated border border-line rounded-md p-3 mb-3 space-y-1.5">
              <p className="font-semibold text-ink">Cómo entrar con Telegram</p>
              <ol className="list-decimal list-inside space-y-1">
                <li>
                  Envía <code className="font-semibold">/login</code> a{" "}
                  {BOT_USERNAME ? (
                    <a
                      className="text-accent underline inline-flex items-center gap-1"
                      href={`https://t.me/${BOT_USERNAME}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      @{BOT_USERNAME}
                    </a>
                  ) : (
                    "tu bot de Telegram"
                  )}{" "}
                  (o pulsa <b>Código web</b> en Ajustes).
                </li>
                <li>Copia el código de 6 dígitos que te responde el bot.</li>
                <li>Escríbelo abajo para iniciar sesión.</li>
              </ol>
              <p className="text-[11px] text-faint">El código dura 10 minutos y solo sirve una vez.</p>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void post("/api/auth/code", { code });
              }}
              className="space-y-3"
            >
              <div>
                <label className="label" htmlFor="login-code">Código de Telegram</label>
                <input
                  id="login-code"
                  className="input tracking-[0.35em] text-center text-lg py-2.5"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  placeholder="000000"
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  required
                />
              </div>
              <button className="btn btn-primary w-full py-2.5" disabled={busy || code.length !== 6}>
                {busy ? "Entrando…" : "Entrar con código"}
              </button>
              <p className="text-[11px] text-muted text-center pt-1">
                <button
                  type="button"
                  className="font-semibold text-ink hover:text-accent"
                  onClick={() => setMode("login")}
                >
                  Prefiero correo y contraseña
                </button>
              </p>
            </form>
          </>
        )}
      </div>
    </main>
  );
}
