"use client";

import { PaperAirplaneIcon, SparklesIcon, TrashIcon } from "@heroicons/react/24/outline";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { useModal } from "@/components/Modal";
import { useData } from "@/lib/use-data";

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  created_at?: string;
}

const WELCOME = "Hola, soy Lukitas. ¿En qué te puedo ayudar con tus finanzas?";
const SUGGESTIONS = [
  "¿Cómo voy este mes?",
  "¿En qué gasté más este mes?",
  "Dame consejos para ahorrar según mis gastos",
  "¿Cuánto me costaría un préstamo de 2.000.000 a 18% EA en 8 meses?",
];

function AssistantAvatar() {
  return (
    <span className="h-6 w-6 rounded-md bg-accent-soft border border-line flex items-center justify-center shrink-0">
      <SparklesIcon className="h-3.5 w-3.5 text-accent" />
    </span>
  );
}

export default function LukitasPage() {
  const { data, loading, error } = useData();
  const modal = useModal();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [enabled, setEnabled] = useState(true);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/lukitas", { cache: "no-store" });
        if (res.status === 401) {
          window.location.href = "/login";
          return;
        }
        const json = await res.json();
        if (!res.ok || !json.ok) throw new Error(json.error || "No se pudo cargar la conversación.");
        if (!cancelled) {
          setMessages((json.messages || []) as ChatMessage[]);
          setEnabled(Boolean(json.enabled));
        }
      } catch (err) {
        if (!cancelled) {
          await modal.alert({
            title: "No se pudo cargar Lukitas",
            message: err instanceof Error ? err.message : "Inténtalo de nuevo en un rato.",
            tone: "danger",
          });
        }
      } finally {
        if (!cancelled) setLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, sending]);

  async function send(textOverride?: string) {
    const content = (textOverride ?? input).trim();
    if (!content || sending) return;
    if (!enabled) return;
    const tempId = `u-${Date.now()}`;
    setInput("");
    setSending(true);
    setMessages((prev) => [...prev, { id: tempId, role: "user", content }]);

    try {
      const res = await fetch("/api/lukitas", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: content }),
      });
      if (res.status === 401) {
        window.location.href = "/login";
        return;
      }
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || "Lukitas no pudo responder.");
      setMessages((prev) => [
        ...prev,
        { id: `a-${Date.now()}`, role: "assistant", content: String(json.reply || "") },
      ]);
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      setInput(content);
      await modal.alert({
        title: "Lukitas no pudo responder",
        message: err instanceof Error ? err.message : "Inténtalo de nuevo en un rato.",
        tone: "danger",
      });
    } finally {
      setSending(false);
    }
  }

  async function clearChat() {
    const confirmed = await modal.confirm({
      title: "Nueva conversación",
      message: "Se borrarán los mensajes de esta conversación con Lukitas. ¿Quieres continuar?",
      confirmLabel: "Borrar conversación",
      tone: "danger",
    });
    if (!confirmed) return;
    try {
      const res = await fetch("/api/lukitas", { method: "DELETE" });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || "No se pudo borrar la conversación.");
      setMessages([]);
      setInput("");
    } catch (err) {
      await modal.alert({
        title: "No se pudo borrar la conversación",
        message: err instanceof Error ? err.message : "Inténtalo de nuevo en un rato.",
        tone: "danger",
      });
    }
  }

  if (loading && !data) return <AppShell><p className="text-xs text-muted">Cargando…</p></AppShell>;
  if (error && !data) return <AppShell><p className="text-xs text-negative">{error}</p></AppShell>;
  if (!data) return null;

  return (
    <AppShell userName={data.user.first_name}>
      <div className="page">
        <div className="card flex flex-col h-[calc(100dvh-8rem)] min-h-[430px] overflow-hidden">
          <div className="flex items-center justify-between gap-2 border-b border-line p-3">
            <div className="flex items-center gap-2 min-w-0">
              <span className="h-9 w-9 rounded-lg bg-accent-soft border border-line flex items-center justify-center shrink-0">
                <SparklesIcon className="h-5 w-5 text-accent" />
              </span>
              <div className="min-w-0">
                <h1 className="text-sm font-bold text-ink">Lukitas</h1>
                <p className="text-[11px] text-muted truncate">Asistente financiero personal</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void clearChat()}
              disabled={sending || messages.length === 0}
              className="btn btn-ghost btn-xs"
            >
              <TrashIcon className="h-3 w-3" />
              Nueva conversación
            </button>
          </div>

          {!enabled && (
            <div className="border-b border-line bg-warning-soft px-3 py-2 text-[11px] text-warning flex flex-wrap items-center justify-between gap-2">
              <span>Lukitas está desactivada. Actívala en Ajustes → Asistente IA para conversar.</span>
              <Link href="/ajustes" className="btn btn-primary btn-xs">Ir a Ajustes</Link>
            </div>
          )}

          <div className="flex-1 overflow-y-auto p-3 space-y-3 bg-canvas">
            {!loaded ? (
              <p className="text-xs text-muted">Cargando conversación…</p>
            ) : messages.length === 0 && !sending ? (
              <div className="max-w-xl mx-auto py-4 space-y-3">
                <div className="flex items-start gap-2">
                  <AssistantAvatar />
                  <div className="rounded-lg rounded-tl-sm bg-elevated border border-line px-3 py-2 text-xs text-ink whitespace-pre-wrap leading-relaxed">
                    {WELCOME}
                  </div>
                </div>
                <div className="pl-8 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {SUGGESTIONS.map((suggestion) => (
                    <button
                      key={suggestion}
                      type="button"
                      onClick={() => void send(suggestion)}
                      disabled={!enabled || sending}
                      className="text-left rounded-md border border-line bg-surface hover:bg-elevated px-2.5 py-2 text-[11px] text-muted transition disabled:opacity-50"
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((message) =>
                message.role === "user" ? (
                  <div key={message.id} className="flex justify-end">
                    <div className="max-w-[85%] rounded-lg rounded-tr-sm bg-accent text-white px-3 py-2 text-xs whitespace-pre-wrap leading-relaxed">
                      {message.content}
                    </div>
                  </div>
                ) : (
                  <div key={message.id} className="flex items-start gap-2">
                    <AssistantAvatar />
                    <div className="max-w-[85%]">
                      <div className="text-[10px] font-semibold text-muted mb-0.5">Lukitas</div>
                      <div className="rounded-lg rounded-tl-sm bg-elevated border border-line px-3 py-2 text-xs text-ink whitespace-pre-wrap leading-relaxed">
                        {message.content}
                      </div>
                    </div>
                  </div>
                ),
              )
            )}

            {sending && (
              <div className="flex items-start gap-2">
                <AssistantAvatar />
                <div className="max-w-[85%]">
                  <div className="text-[10px] font-semibold text-muted mb-0.5">Lukitas</div>
                  <div className="rounded-lg rounded-tl-sm bg-elevated border border-line px-3 py-2 text-xs text-muted animate-pulse">
                    Lukitas está escribiendo…
                  </div>
                </div>
              </div>
            )}
            <div ref={bottomRef} />
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
            className="border-t border-line p-2.5 flex items-end gap-2"
          >
            <textarea
              className="input min-h-[38px] max-h-28 resize-none"
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void send();
                }
              }}
              placeholder={enabled ? "Escríbele a Lukitas…" : "Lukitas está desactivada"}
              disabled={!enabled || sending}
              maxLength={2000}
              aria-label="Mensaje para Lukitas"
            />
            <button
              type="submit"
              className="btn btn-primary"
              disabled={!enabled || sending || !input.trim()}
            >
              <PaperAirplaneIcon className="h-4 w-4" />
              <span className="hidden sm:inline">Enviar</span>
            </button>
          </form>
        </div>
      </div>
    </AppShell>
  );
}
