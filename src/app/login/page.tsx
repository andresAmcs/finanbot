"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useModal } from "@/components/Modal";
import { ThemeToggle } from "@/components/Theme";

const BOT_USERNAME = process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME || "";
type Mode = "telegram" | "login" | "register";

export default function LoginPage() {
  const router = useRouter();
  const modal = useModal();
  const [mode, setMode] = useState<Mode>("telegram");
  const [code, setCode] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [devCode, setDevCode] = useState("");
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

  return (
    <main className="min-h-screen flex items-center justify-center p-3 bg-canvas">
      <div className="card p-5 w-full max-w-sm">
        <div className="flex items-start justify-between gap-2 mb-3">
          <div>
            <h1 className="page-title">Mis Finanzas</h1>
            <p className="page-subtitle">Registra gastos desde Telegram y consulta tus finanzas aquí.</p>
          </div>
          <ThemeToggle compact />
        </div>

        <div className="grid grid-cols-3 gap-1 mb-3">
          <button
            type="button"
            className={`btn btn-xs ${mode === "telegram" ? "btn-primary" : "btn-ghost"}`}
            onClick={() => setMode("telegram")}
          >
            Telegram
          </button>
          <button
            type="button"
            className={`btn btn-xs ${mode === "login" ? "btn-primary" : "btn-ghost"}`}
            onClick={() => setMode("login")}
          >
            Entrar
          </button>
          <button
            type="button"
            className={`btn btn-xs ${mode === "register" ? "btn-primary" : "btn-ghost"}`}
            onClick={() => setMode("register")}
          >
            Crear cuenta
          </button>
        </div>

        {mode === "telegram" && (
          <>
            <div className="text-left text-xs text-muted bg-elevated border border-line rounded p-3 mb-3 space-y-1.5">
              <p className="font-semibold text-ink">Cómo entrar con Telegram</p>
              <ol className="list-decimal list-inside space-y-1">
                <li>
                  Envía <code className="font-semibold">/login</code> a{" "}
                  {BOT_USERNAME ? (
                    <a
                      className="text-accent underline"
                      href={`https://t.me/${BOT_USERNAME}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      @{BOT_USERNAME}
                    </a>
                  ) : (
                    "tu bot de Telegram"
                  )}{" "}
                  (o pulsa <b>🔐 Código web</b> en Ajustes).
                </li>
                <li>Copia el código de 6 dígitos que te responde el bot.</li>
                <li>Escríbelo abajo para iniciar sesión.</li>
              </ol>
              <p className="text-[11px] text-faint">El código dura 10 minutos y solo sirve una vez.</p>
            </div>

            <form onSubmit={(e) => { e.preventDefault(); void post("/api/auth/code", { code }); }} className="text-left">
              <label className="label" htmlFor="login-code">Código de Telegram</label>
              <div className="flex gap-1.5">
                <input
                  id="login-code"
                  className="input tracking-widest text-center text-base"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  placeholder="000000"
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  required
                />
                <button className="btn btn-primary whitespace-nowrap" disabled={busy || code.length !== 6}>
                  Entrar
                </button>
              </div>
            </form>
          </>
        )}

        {mode === "login" && (
          <form
            onSubmit={(e) => { e.preventDefault(); void post("/api/auth/login", { email, password }); }}
            className="text-left space-y-2.5"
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
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>
            <button className="btn btn-primary w-full" disabled={busy || !email || !password}>
              Iniciar sesión
            </button>
            <p className="text-[11px] text-muted text-center">
              ¿Aún no tienes cuenta?{" "}
              <button type="button" className="text-accent underline" onClick={() => setMode("register")}>
                Crear cuenta
              </button>
            </p>
          </form>
        )}

        {mode === "register" && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void post(
                "/api/auth/register",
                { email, password, name },
                "Tu cuenta fue creada. En Ajustes → Vincular Telegram puedes unirla con tu bot cuando quieras.",
              );
            }}
            className="text-left space-y-2.5"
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
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>
            <button className="btn btn-primary w-full" disabled={busy || !email || password.length < 8}>
              Crear cuenta y entrar
            </button>
            <p className="text-[11px] text-muted text-center">
              Después podrás vincular tu Telegram en <b>Ajustes → Vincular Telegram</b>, sin perder tus datos.
            </p>
            <p className="text-[11px] text-muted text-center">
              ¿Ya tienes cuenta?{" "}
              <button type="button" className="text-accent underline" onClick={() => setMode("login")}>
                Entrar
              </button>
            </p>
          </form>
        )}

        <details className="mt-4 border-t border-line pt-3 text-left">
          <summary className="cursor-pointer text-[11px] text-muted">
            ¿Tienes un código de acceso de respaldo (DEV_LOGIN_CODE)?
          </summary>
          <form
            onSubmit={(e) => { e.preventDefault(); void post("/api/auth/dev", { code: devCode }); }}
            className="mt-2"
          >
            <label className="label">Código de respaldo</label>
            <div className="flex gap-1.5">
              <input
                className="input"
                type="password"
                placeholder="Código de acceso"
                value={devCode}
                onChange={(e) => setDevCode(e.target.value)}
              />
              <button className="btn btn-ghost whitespace-nowrap" disabled={busy || !devCode}>
                Entrar
              </button>
            </div>
          </form>
        </details>
      </div>
    </main>
  );
}
