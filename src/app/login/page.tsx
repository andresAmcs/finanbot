"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

const BOT_USERNAME = process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME || "";

export default function LoginPage() {
  const router = useRouter();
  const [error, setError] = useState("");
  const [code, setCode] = useState("");
  const [devCode, setDevCode] = useState("");
  const [busy, setBusy] = useState(false);

  async function loginWithCode(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/auth/code", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || "Código incorrecto");
      router.push("/");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error de autenticación");
      setBusy(false);
    }
  }

  async function devLogin(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/auth/dev", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: devCode }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || "Código incorrecto");
      router.push("/");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error");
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

        <div className="text-left text-sm text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-4 mb-5 space-y-2">
          <p className="font-semibold">Cómo entrar</p>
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

        <form onSubmit={loginWithCode} className="text-left">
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
            <button className="btn whitespace-nowrap" disabled={busy || code.length !== 6}>
              Entrar
            </button>
          </div>
        </form>

        <details className="mt-6 border-t border-slate-100 pt-4 text-left">
          <summary className="cursor-pointer text-xs text-slate-500">
            ¿Tienes un código de acceso de respaldo (DEV_LOGIN_CODE)?
          </summary>
          <form onSubmit={devLogin} className="mt-3">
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
