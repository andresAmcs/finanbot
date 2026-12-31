"use client";

import { CheckCircleIcon, PlayIcon } from "@heroicons/react/24/outline";
import { useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { useModal } from "@/components/Modal";
import { apiFetch, useData } from "@/lib/use-data";
import type { UserSettings } from "@/lib/types";

const BOT_USERNAME = process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME || "";

const DAYS = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];

export default function AjustesPage() {
  const { data, loading, error, refresh } = useData();
  const modal = useModal();
  const [settings, setSettings] = useState<UserSettings | null>(null);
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
          setLinkCode("");
          void refresh();
          await modal.alert({
            title: "Telegram vinculado",
            message: "Tu cuenta de Telegram quedó vinculada correctamente.",
            tone: "success",
          });
        }
        return true;
      }
    } catch {
      // Se reintenta al comprobar o en el siguiente sondeo.
    }
    return false;
  }

  useEffect(() => { void checkLink(); }, []);

  useEffect(() => {
    if (!linkCode) return;
    const timer = setInterval(() => { void checkLink(); }, 4000);
    return () => clearInterval(timer);
  }, [linkCode]);

  async function startLink() {
    setBusy(true);
    try {
      const res = await apiFetch<{ code: string; expiresInMinutes: number }>("/api/auth/link/start", "POST");
      setLinkCode(res.code);
    } catch (err) {
      await modal.alert({
        title: "No se pudo generar el código",
        message: err instanceof Error ? err.message : "Inténtalo de nuevo.",
        tone: "danger",
      });
    } finally {
      setBusy(false);
    }
  }

  if (loading && !data) return <AppShell><p className="text-xs text-muted">Cargando…</p></AppShell>;
  if (error && !data) return <AppShell><p className="text-xs text-negative">{error}</p></AppShell>;
  if (!data) return null;

  const current: UserSettings = settings || data.user.settings;

  function patch(partial: Partial<UserSettings>) {
    setSettings({ ...current, ...partial });
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch("/api/settings", "PATCH", current);
      setSettings(null);
      await refresh();
      await modal.alert({ title: "Ajustes guardados", tone: "success" });
    } catch (err) {
      await modal.alert({
        title: "No se pudieron guardar los ajustes",
        message: err instanceof Error ? err.message : "Inténtalo de nuevo.",
        tone: "danger",
      });
    } finally {
      setBusy(false);
    }
  }

  async function triggerJobs() {
    setBusy(true);
    try {
      const res = await apiFetch<{ actions: string[] }>("/api/jobs/trigger", "POST");
      await modal.alert({
        title: "Tareas ejecutadas",
        message: res.actions.length
          ? `Avisos enviados: ${res.actions.join(", ")}`
          : "No había avisos pendientes para esta hora.",
      });
    } catch (err) {
      await modal.alert({
        title: "No se pudieron ejecutar las tareas",
        message: err instanceof Error ? err.message : "Inténtalo de nuevo.",
        tone: "danger",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppShell userName={data.user.first_name}>
      <div className="page">
        <div>
          <h1 className="page-title">Ajustes y notificaciones</h1>
          <p className="page-subtitle">Todas las horas se interpretan en America/Bogota (UTC−5)</p>
        </div>

        <form onSubmit={save} className="card p-3 space-y-3">
          <h2 className="section-title">Notificaciones de Telegram</h2>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end">
            <label className="flex items-center gap-2 text-xs text-ink">
              <input type="checkbox" checked={current.notifications_enabled} onChange={(e) => patch({ notifications_enabled: e.target.checked })} />
              Activar notificaciones
            </label>
            <div>
              <label className="label">Recordatorio diario</label>
              <input type="time" className="input" value={current.reminder_time} onChange={(e) => patch({ reminder_time: e.target.value })} />
            </div>
            <label className="flex items-center gap-2 text-xs text-ink pb-1.5">
              <input type="checkbox" checked={current.reminder_enabled} onChange={(e) => patch({ reminder_enabled: e.target.checked })} />
              Enviar recordatorio
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end border-t border-line pt-3">
            <label className="flex items-center gap-2 text-xs text-ink pb-1.5">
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

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-end border-t border-line pt-3">
            <div>
              <label className="label">Avisar al llegar al % del presupuesto</label>
              <input className="input" type="number" min="10" max="200" value={current.budget_alert_pct} onChange={(e) => patch({ budget_alert_pct: Number(e.target.value) })} />
            </div>
            <div>
              <label className="label">Presupuesto global mensual (0 = sin límite)</label>
              <input className="input" type="number" min="0" value={current.global_budget} onChange={(e) => patch({ global_budget: Number(e.target.value) })} />
            </div>
          </div>

          <div className="border-t border-line pt-3 flex flex-wrap items-center justify-between gap-2">
            <label className="flex items-center gap-2 text-xs text-ink">
              <input type="checkbox" checked={current.llm_enabled} onChange={(e) => patch({ llm_enabled: e.target.checked })} />
              <span>
                Asistente IA (Gemini): preguntas libres, importar audios/fotos/archivos y frases complejas{" "}
                <span className="text-[10px] text-faint">· requiere GEMINI_API_KEY</span>
              </span>
            </label>
            <button className="btn btn-primary" disabled={busy}>Guardar cambios</button>
          </div>
        </form>

        <div className="card p-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="section-title">Probar notificaciones ahora</h2>
            <p className="text-[11px] text-muted mt-0.5">Ejecuta ahora tus avisos pendientes (solo tu cuenta).</p>
          </div>
          <button onClick={() => void triggerJobs()} disabled={busy} className="btn btn-ghost">
            <PlayIcon className="h-3.5 w-3.5" />
            Ejecutar tareas
          </button>
        </div>

        <div className="card p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="section-title">Vincular Telegram</h2>
              <p className="text-[11px] text-muted mt-0.5">
                Une esta cuenta con tu bot para registrar por chat y recibir notificaciones. Se fusionan tus datos existentes.
              </p>
            </div>
            {linkState?.linked ? (
              <span className="text-[11px] font-semibold text-positive bg-positive-soft border border-line rounded px-2 py-1 inline-flex items-center gap-1">
                <CheckCircleIcon className="h-3.5 w-3.5 shrink-0" />
                Vinculado {linkState.username ? `@${linkState.username}` : `(ID ${linkState.telegramUserId})`}
              </span>
            ) : linkState && !linkState.isWebAccount ? (
              <span className="text-[11px] font-semibold text-warning bg-warning-soft border border-line rounded px-2 py-1">
                Sesión de Telegram · inicia sesión con correo para vincular
              </span>
            ) : (
              <button onClick={() => void startLink()} disabled={busy} className="btn btn-primary">
                {linkCode ? "Generar otro código" : "Generar código"}
              </button>
            )}
          </div>

          {linkState && !linkState.isWebAccount && !linkState.linked && (
            <p className="text-[11px] text-warning bg-warning-soft border border-line rounded px-2.5 py-2">
              Estás entrando con un código de Telegram, no con tu cuenta de correo. Cierra sesión en el menú lateral y vuelve a entrar con <b>Entrar</b> (correo y contraseña) para poder vincular tu Telegram.
            </p>
          )}

          {linkCode && !linkState?.linked && (
            <div className="bg-warning-soft border border-line rounded p-3 text-xs space-y-1.5">
              <p className="text-ink">
                1. Abre{" "}
                {BOT_USERNAME ? (
                  <a className="text-accent underline" href={`https://t.me/${BOT_USERNAME}`} target="_blank" rel="noreferrer">
                    @{BOT_USERNAME}
                  </a>
                ) : (
                  "tu bot de Telegram"
                )}{" "}
                y envía:
              </p>
              <p className="font-mono font-bold text-sm text-ink">/vincular {linkCode}</p>
              <p className="text-[11px] text-muted">El código dura 10 minutos y solo sirve una vez.</p>
              <button onClick={() => { void checkLink(); void refresh(); }} className="btn btn-ghost btn-xs">
                Ya lo envié · Comprobar
              </button>
            </div>
          )}
        </div>

        <div className="card p-3 text-xs text-muted space-y-1">
          <h2 className="section-title mb-1">Tu chat de Telegram</h2>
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
