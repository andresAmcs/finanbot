"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

const BOT_USERNAME = process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME || "";
type Mode = "telegram" | "login" | "register";

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("telegram");
  const [error, setError] = useState("");
  const [code, setCode] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [devCode, setDevCode] = useState("");
  const [busy, setBusy] = useState(false);

  function switchMode(next: Mode) {
    setMode(next);
    setError("");
  }

  async function post(url: string, body: Record<string, unknown>, successMsg?: string) {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || "No se pudo iniciar sesión");
      if (successMsg) {
        alert(successMsg);
      }
      router.push("/");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error de autenticación");
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen flex items-center justify-center p-4">
      <div className="card p-8 w-full max-w-md text-center">
        <div className="text-3xl mb-2">💰</div>
        <h1 className="text-2xl font-bold mb-1">Mis Finanzas</h1>
        <p className="text-sm text-slate-500 mb-6">
          Registra gastos desde Telegram y consulta tus finanzas aquí.
        </p>

        <div className="grid grid-cols-3 gap-1.5 mb-5">
          <button
            type="button"
            className={`btn ${mode === "telegram" ? "btn-primary" : "btn-ghost"}`}
            onClick={() => switchMode("telegram")}
          >
            Telegram
          </button>
          <button
            type="button"
            className={`btn ${mode === "login" ? "btn-primary" : "btn-ghost"}`}
            onClick={() => switchMode("login")}
          >
            Entrar
          </button>
          <button
            type="button"
            className={`btn ${mode === "register" ? "btn-primary" : "btn-ghost"}`}
            onClick={() => switchMode("register")}
          >
            Crear cuenta
          </button>
        </div>

        {mode === "telegram" && (
          <>
            <div className="text-left text-sm text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-4 mb-5 space-y-2">
              <p className="font-semibold">Cómo entrar con Telegram</p>
              <ol className="list-decimal list-inside space-y-1">
                <li>
                  Envía <code className="font-semibold">/login</code> a{" "}
                  {BOT_USERNAME ? (
                    <a
                      className="text-indigo-600 underline"
                      href={`https://t.me/${BOT_USERNAME}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      @{BOT_USERNAME}
                    </a>
                  ) : (
                    "tu bot de Telegram"
                  )}{" "}
                  (o pulsa <b>🔐 Código para entrar a la web</b> en el menú).
                </li>
                <li>Copia el código de 6 dígitos que te responde el bot.</li>
                <li>Escríbelo abajo para iniciar sesión.</li>
              </ol>
              <p className="text-xs text-slate-500">El código dura 10 minutos y solo sirve una vez.</p>
            </div>

            <form onSubmit={(e) => { e.preventDefault(); void post("/api/auth/code", { code }); }} className="text-left">
              <label className="label" htmlFor="login-code">Código de Telegram</label>
              <div className="flex gap-2">
                <input
                  id="login-code"
                  className="input tracking-widest text-center text-lg"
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
            className="text-left space-y-3"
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
            <p className="text-xs text-slate-500 text-center">
              ¿Aún no tienes cuenta?{" "}
              <button type="button" className="text-indigo-600 underline" onClick={() => switchMode("register")}>
                Crear cuenta
              </button>
            </p>
          </form>
        )}

        {mode === "register" && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void post("/api/auth/register", { email, password, name },
                "Cuenta creada. En Ajustes → Vincular Telegram puedes unirla con tu bot cuando quieras.");
            }}
            className="text-left space-y-3"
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
            <p className="text-xs text-slate-500 text-center">
              Después podrás vincular tu Telegram en <b>Ajustes → Vincular Telegram</b>, sin perder tus datos.
            </p>
            <p className="text-xs text-slate-500 text-center">
              ¿Ya tienes cuenta?{" "}
              <button type="button" className="text-indigo-600 underline" onClick={() => switchMode("login")}>
                Entrar
              </button>
            </p>
          </form>
        )}

        <details className="mt-6 border-t border-slate-100 pt-4 text-left">
          <summary className="cursor-pointer text-xs text-slate-500">
            ¿Tienes un código de acceso de respaldo (DEV_LOGIN_CODE)?
          </summary>
          <form
            onSubmit={(e) => { e.preventDefault(); void post("/api/auth/dev", { code: devCode }); }}
            className="mt-3"
          >
            <label className="label">Código de respaldo</label>
            <div className="flex gap-2">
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

        {error && <p className="mt-4 text-sm text-rose-600">{error}</p>}
      </div>
    </main>
  );
}
