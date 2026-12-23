"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

declare global {
  interface Window {
    onTelegramAuth?: (user: Record<string, string | number>) => void;
  }
}

const BOT_USERNAME = process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME || "";

export default function LoginPage() {
  const router = useRouter();
  const [error, setError] = useState("");
  const [devCode, setDevCode] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!BOT_USERNAME) return;
    window.onTelegramAuth = async (user) => {
      setBusy(true);
      setError("");
      try {
        const payload: Record<string, string> = {};
        for (const [k, v] of Object.entries(user)) payload[k] = String(v);
        const res = await fetch("/api/auth/telegram", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
        });
        const json = await res.json();
        if (!res.ok || !json.ok) throw new Error(json.error || "No se pudo iniciar sesión");
        router.push("/");
        router.refresh();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Error de autenticación");
        setBusy(false);
      }
    };

    const script = document.createElement("script");
    script.async = true;
    script.src = "https://telegram.org/js/telegram-widget.js?22";
    script.setAttribute("data-telegram-login", BOT_USERNAME);
    script.setAttribute("data-size", "large");
    script.setAttribute("data-onauth", "onTelegramAuth(user)");
    script.setAttribute("data-request-access", "write");
    document.getElementById("tg-login")?.appendChild(script);
    return () => {
      delete window.onTelegramAuth;
    };
  }, [router]);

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

        {BOT_USERNAME ? (
          <div id="tg-login" className="flex justify-center" />
        ) : (
          <div className="text-left text-xs text-slate-600 bg-amber-50 border border-amber-200 rounded-lg p-3 mb-5">
            Configura <code>NEXT_PUBLIC_TELEGRAM_BOT_USERNAME</code> en <code>.env.local</code> y registra el dominio
            con <code>/setdomain</code> en @BotFather para habilitar el acceso con Telegram.
          </div>
        )}

        <form onSubmit={devLogin} className="mt-6 border-t border-slate-100 pt-5 text-left">
          <label className="label">Acceso local de pruebas (DEV_LOGIN_CODE)</label>
          <div className="flex gap-2">
            <input
              className="input"
              type="password"
              placeholder="Código de desarrollo"
              value={devCode}
              onChange={(e) => setDevCode(e.target.value)}
            />
            <button className="btn btn-ghost whitespace-nowrap" disabled={busy || !devCode}>
              Entrar
            </button>
          </div>
        </form>

        {error && <p className="mt-4 text-sm text-rose-600">{error}</p>}
      </div>
    </main>
  );
}
