"use client";

import { useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { apiFetch, useData } from "@/lib/use-data";
import type { UserSettings } from "@/lib/types";

const BOT_USERNAME = process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME || "";

const DAYS = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];

export default function AjustesPage() {
  const { data, loading, error, refresh } = useData();
  const [settings, setSettings] = useState<UserSettings | null>(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [linkState, setLinkState] = useState<{
    isWebAccount: boolean;
    linked: boolean;
    telegramUserId: number | null;
    username: string | null;
    email?: string;
  } | null>(null);
  const [linkCode, setLinkCode] = useState("");

  async function checkLink(): Promise<boolean> {
    try {
      const res = await apiFetch<{
        isWebAccount: boolean;
        linked: boolean;
        telegramUserId: number | null;
        username: string | null;
        email?: string;
      }>("/api/auth/link/status", "GET");
      setLinkState(res);
      if (res.linked) {
        if (linkCode) {
          setNotice("✅ Telegram vinculado correctamente a tu cuenta web.");
          setLinkCode("");
          void refresh();
        }
        return true;
      }
    } catch {
      // Se reintenta al comprobar o en el siguiente sondeo.
    }
    return false;
  }

  useEffect(() => { void checkLink(); }, []);

  // Mientras haya un código pendiente, comprueba automáticamente si el bot confirmó la vinculación.
  useEffect(() => {
    if (!linkCode) return;
    const timer = setInterval(() => { void checkLink(); }, 4000);
    return () => clearInterval(timer);
  }, [linkCode]);

  async function startLink() {
    setBusy(true);
    setNotice("");
    try {
      const res = await apiFetch<{ code: string; expiresInMinutes: number }>("/api/auth/link/start", "POST");
      setLinkCode(res.code);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "No se pudo generar el código");
    } finally {
      setBusy(false);
    }
  }

  if (loading && !data) return <AppShell><p className="text-sm text-slate-500">Cargando…</p></AppShell>;
  if (error && !data) return <AppShell><p className="text-sm text-rose-600">{error}</p></AppShell>;
  if (!data) return null;

  const current: UserSettings = settings || data.user.settings;

  function patch(partial: Partial<UserSettings>) {
    setSettings({ ...current, ...partial });
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice("");
    try {
      await apiFetch("/api/settings", "PATCH", current);
      setNotice("Ajustes guardados");
      setSettings(null);
      await refresh();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Error");
    } finally {
      setBusy(false);
    }
  }

  async function triggerJobs() {
    setBusy(true);
    setNotice("");
    try {
      const res = await apiFetch<{ actions: string[] }>("/api/jobs/trigger", "POST");
      setNotice(res.actions.length ? `Avisos enviados: ${res.actions.join(", ")}` : "No había avisos pendientes para esta hora.");
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppShell userName={data.user.first_name}>
      <div className="space-y-5 max-w-3xl">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Ajustes y notificaciones</h1>
          <p className="text-sm text-slate-500">Todas las horas se interpretan en America/Bogota (UTC−5)</p>
        </div>
        {notice && <div className="text-sm text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">{notice}</div>}

        <form onSubmit={save} className="card p-5 space-y-4">
          <h2 className="font-semibold text-sm">Notificaciones de Telegram</h2>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={current.notifications_enabled} onChange={(e) => patch({ notifications_enabled: e.target.checked })} />
              Activar notificaciones
            </label>
            <div>
              <label className="label">Recordatorio diario</label>
              <input type="time" className="input" value={current.reminder_time} onChange={(e) => patch({ reminder_time: e.target.value })} />
            </div>
            <label className="flex items-center gap-2 text-sm pb-2">
              <input type="checkbox" checked={current.reminder_enabled} onChange={(e) => patch({ reminder_enabled: e.target.checked })} />
              Enviar recordatorio
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end border-t border-slate-100 pt-4">
            <label className="flex items-center gap-2 text-sm pb-2">
              <input type="checkbox" checked={current.summary_enabled} onChange={(e) => patch({ summary_enabled: e.target.checked })} />
              Enviar resumen
            </label>
            <div>
              <label className="label">Frecuencia</label>
              <select className="select" value={current.summary_frequency} onChange={(e) => patch({ summary_frequency: e.target.value as "daily" | "weekly" })}>
                <option value="daily">Diario</option>
                <option value="weekly">Semanal</option>
              </select>
            </div>
            <div>
              <label className="label">Hora</label>
              <input type="time" className="input" value={current.summary_time} onChange={(e) => patch({ summary_time: e.target.value })} />
            </div>
            <div>
              <label className="label">Día (semanal)</label>
              <select className="select" value={current.summary_weekday} onChange={(e) => patch({ summary_weekday: Number(e.target.value) })}>
                {DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end border-t border-slate-100 pt-4">
            <div>
              <label className="label">Avisar al llegar al % del presupuesto</label>
              <input className="input" type="number" min="10" max="200" value={current.budget_alert_pct} onChange={(e) => patch({ budget_alert_pct: Number(e.target.value) })} />
            </div>
            <div>
              <label className="label">Presupuesto global mensual (0 = sin límite)</label>
              <input className="input" type="number" min="0" value={current.global_budget} onChange={(e) => patch({ global_budget: Number(e.target.value) })} />
            </div>
          </div>

          <div className="border-t border-slate-100 pt-4 flex items-center justify-between">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={current.llm_enabled} onChange={(e) => patch({ llm_enabled: e.target.checked })} />
              Asistente IA (Gemini): preguntas libres, importar audios/fotos/archivos y frases complejas <span className="text-xs text-slate-400">· requiere GEMINI_API_KEY</span>
            </label>
            <button className="btn btn-primary" disabled={busy}>Guardar cambios</button>
          </div>
        </form>

        <div className="card p-5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-semibold text-sm">Probar notificaciones ahora</h2>
            <p className="text-xs text-slate-500 mt-0.5">Ejecuta ahora tus avisos pendientes (solo tu cuenta).</p>
          </div>
          <button onClick={triggerJobs} disabled={busy} className="btn btn-ghost">▶ Ejecutar tareas</button>
        </div>

        <div className="card p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-semibold text-sm">Vincular Telegram</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Une esta cuenta con tu bot para registrar por chat y recibir notificaciones. Se fusionan tus datos existentes.
              </p>
            </div>
            {linkState?.linked ? (
              <span className="text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-1.5">
                ✅ Vinculado {linkState.username ? `@${linkState.username}` : `(ID ${linkState.telegramUserId})`}
              </span>
            ) : linkState && !linkState.isWebAccount ? (
              <span className="text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-1.5">
                Sesión de Telegram · inicia sesión con correo para vincular
              </span>
            ) : (
              <button onClick={startLink} disabled={busy} className="btn btn-primary">
                {linkCode ? "Generar otro código" : "Generar código"}
              </button>
            )}
          </div>

          {linkState && !linkState.isWebAccount && !linkState.linked && (
            <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
              Estás entrando con un código de Telegram, no con tu cuenta de correo. Cierra sesión en el menú lateral y vuelve a entrar con <b>Entrar</b> (correo y contraseña) para poder vincular tu Telegram.
            </p>
          )}

          {linkCode && !linkState?.linked && (
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 text-sm space-y-2">
              <p>
                1. Abre{" "}
                {BOT_USERNAME ? (
                  <a className="text-indigo-600 underline" href={`https://t.me/${BOT_USERNAME}`} target="_blank" rel="noreferrer">
                    @{BOT_USERNAME}
                  </a>
                ) : (
                  "tu bot de Telegram"
                )}{" "}
                y envía:
              </p>
              <p className="font-mono font-bold text-base">/vincular {linkCode}</p>
              <p className="text-xs text-slate-600">El código dura 10 minutos y solo sirve una vez.</p>
              <button onClick={() => { void checkLink(); void refresh(); }} className="btn btn-ghost">
                Ya lo envié · Comprobar
              </button>
            </div>
          )}
        </div>

        <div className="card p-5 text-sm text-slate-600 space-y-1">
          <h2 className="font-semibold text-slate-800 mb-2">Tu chat de Telegram</h2>
          {data.user.chat_id > 0 ? (
            <p>Vinculado como usuario <code>{data.user.id}</code> · chat <code>{data.user.chat_id}</code></p>
          ) : (
            <p>Aún sin Telegram vinculado. Usa la tarjeta <b>Vincular Telegram</b> de arriba para activar el bot y las notificaciones.</p>
          )}
          <p>Comandos útiles: <code>/resumen</code>, <code>/cuentas</code>, <code>/presupuestos</code>, <code>/ajustes</code>, <code>/deshacer</code>, <code>/probar</code>, <code>/login</code>.</p>
        </div>
      </div>
    </AppShell>
  );
}
