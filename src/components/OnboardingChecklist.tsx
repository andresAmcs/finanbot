"use client";

import { CheckCircleIcon, FlagIcon } from "@heroicons/react/24/outline";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Modal, useModal } from "@/components/Modal";
import { RecurringTemplatesModal } from "@/components/RecurringTemplatesModal";
import type { OnboardingState } from "@/lib/onboarding";
import { apiFetch } from "@/lib/use-data";
import type { AccountRow, CategoryRow } from "@/lib/types";

export function OnboardingChecklist({
  initial,
  accounts,
  categories,
}: {
  initial: OnboardingState;
  accounts: AccountRow[];
  categories: CategoryRow[];
}) {
  const router = useRouter();
  const modal = useModal();
  const [state, setState] = useState(initial);
  const [balancesOpen, setBalancesOpen] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [balances, setBalances] = useState<Record<string, string>>({});

  useEffect(() => {
    setState(initial);
  }, [initial.balancesDone, initial.recurringDone, initial.movementsDone, initial.dismissed]);

  if (state.dismissed || state.allDone) return null;

  const doneCount = [state.balancesDone, state.recurringDone, state.movementsDone].filter(Boolean).length;

  function applyStep(step: "balances" | "recurring" | "dismiss") {
    setState((prev) => {
      const next = { ...prev };
      if (step === "balances") next.balancesDone = true;
      if (step === "recurring") next.recurringDone = true;
      if (step === "dismiss") next.dismissed = true;
      next.allDone = next.balancesDone && next.recurringDone && next.movementsDone;
      return next;
    });
  }

  function openBalances() {
    const map: Record<string, string> = {};
    for (const account of accounts) map[account.id] = String(Number(account.balance || 0));
    setBalances(map);
    setError("");
    setBalancesOpen(true);
  }

  async function submitBalances(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const payload = accounts.map((account) => ({
      account_id: account.id,
      balance: Number(balances[account.id] || 0),
    }));
    if (payload.some((item) => !Number.isFinite(item.balance))) {
      setError("Revisa los saldos ingresados.");
      return;
    }
    setSaving(true);
    try {
      const res = await apiFetch<{ adjusted: number }>("/api/onboarding/balances", "POST", { balances: payload });
      setBalancesOpen(false);
      applyStep("balances");
      router.refresh();
      await modal.alert({
        title: "Saldos guardados",
        message:
          res.adjusted > 0
            ? `Se registraron ${res.adjusted} ajuste(s) de saldo inicial.`
            : "Los saldos ya estaban como los indicaste.",
        tone: "success",
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudieron guardar los saldos.");
    } finally {
      setSaving(false);
    }
  }

  async function startZero() {
    try {
      await apiFetch("/api/onboarding/step", "POST", { step: "balances" });
      applyStep("balances");
      router.refresh();
      await modal.alert({
        title: "Saldos listos",
        message: "Empezamos con todas tus cuentas en 0. Puedes registrar movimientos cuando quieras.",
        tone: "success",
      });
    } catch (err) {
      await modal.alert({
        title: "No se pudo actualizar la puesta a punto",
        message: err instanceof Error ? err.message : "Inténtalo de nuevo.",
        tone: "danger",
      });
    }
  }

  async function dismiss() {
    try {
      await apiFetch("/api/onboarding/step", "POST", { step: "dismiss" });
      applyStep("dismiss");
      router.refresh();
    } catch (err) {
      await modal.alert({
        title: "No se pudo omitir",
        message: err instanceof Error ? err.message : "Inténtalo de nuevo.",
        tone: "danger",
      });
    }
  }

  return (
    <div className="card p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-start gap-2">
          <span className="h-7 w-7 rounded-md bg-accent-soft text-accent flex items-center justify-center shrink-0">
            <FlagIcon className="h-4 w-4" />
          </span>
          <div>
            <h2 className="section-title">Puesta a punto</h2>
            <p className="text-[11px] text-muted mt-0.5">
              Completa estos pasos para dejar tus finanzas listas en pocos minutos.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-[11px] font-semibold text-muted">{doneCount}/3</span>
          <button type="button" onClick={() => void dismiss()} className="text-[11px] text-muted hover:text-ink underline">
            Omitir
          </button>
        </div>
      </div>

      <div className="mt-3 grid grid-cols-1 md:grid-cols-3 gap-2">
        <div className={`rounded-md border border-line p-2.5 ${state.balancesDone ? "bg-positive-soft" : "bg-elevated/40"}`}>
          <div className="flex items-center gap-2">
            {state.balancesDone ? (
              <CheckCircleIcon className="h-4 w-4 text-positive" />
            ) : (
              <span className="h-4 w-4 rounded-full border border-line text-[9px] flex items-center justify-center text-muted">1</span>
            )}
            <span className="text-xs font-semibold text-ink">Saldos iniciales</span>
          </div>
          <p className="text-[11px] text-muted mt-1">Cuánto tienes hoy en cada cuenta.</p>
          {!state.balancesDone && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              <button type="button" onClick={openBalances} className="btn btn-primary btn-xs">Configurar saldos</button>
              <button type="button" onClick={() => void startZero()} className="btn btn-ghost btn-xs">Empezar en 0</button>
            </div>
          )}
        </div>

        <div className={`rounded-md border border-line p-2.5 ${state.recurringDone ? "bg-positive-soft" : "bg-elevated/40"}`}>
          <div className="flex items-center gap-2">
            {state.recurringDone ? (
              <CheckCircleIcon className="h-4 w-4 text-positive" />
            ) : (
              <span className="h-4 w-4 rounded-full border border-line text-[9px] flex items-center justify-center text-muted">2</span>
            )}
            <span className="text-xs font-semibold text-ink">Gastos recurrentes</span>
          </div>
          <p className="text-[11px] text-muted mt-1">Arriendo, servicios, streaming, nómina…</p>
          {!state.recurringDone && (
            <div className="mt-2">
              <button type="button" onClick={() => setTemplatesOpen(true)} className="btn btn-primary btn-xs">
                Usar plantillas
              </button>
            </div>
          )}
        </div>

        <div className={`rounded-md border border-line p-2.5 ${state.movementsDone ? "bg-positive-soft" : "bg-elevated/40"}`}>
          <div className="flex items-center gap-2">
            {state.movementsDone ? (
              <CheckCircleIcon className="h-4 w-4 text-positive" />
            ) : (
              <span className="h-4 w-4 rounded-full border border-line text-[9px] flex items-center justify-center text-muted">3</span>
            )}
            <span className="text-xs font-semibold text-ink">Primeros movimientos</span>
          </div>
          <p className="text-[11px] text-muted mt-1">Registra un gasto o importa tu historial.</p>
          {!state.movementsDone && (
            <div className="mt-2">
              <Link href="/movimientos" className="btn btn-ghost btn-xs">Registrar o importar</Link>
            </div>
          )}
        </div>
      </div>

      <Modal
        open={balancesOpen}
        onClose={() => {
          if (!saving) setBalancesOpen(false);
        }}
        title="Saldos iniciales"
        subtitle="Escribe el saldo actual de cada cuenta; ajustaremos la diferencia como Saldo inicial."
      >
        <form onSubmit={submitBalances} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {accounts.map((account) => (
              <div key={account.id}>
                <label className="label" htmlFor={`balance-${account.id}`}>{account.name}</label>
                <input
                  id={`balance-${account.id}`}
                  className="input"
                  type="number"
                  step="any"
                  value={balances[account.id] ?? ""}
                  onChange={(e) => setBalances({ ...balances, [account.id]: e.target.value })}
                  placeholder="0"
                />
              </div>
            ))}
          </div>
          {error && <p className="text-[11px] text-negative">{error}</p>}
          <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-3">
            <button type="button" className="btn btn-ghost" onClick={() => setBalancesOpen(false)} disabled={saving}>
              Cancelar
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? "Guardando…" : "Guardar saldos"}
            </button>
          </div>
        </form>
      </Modal>

      <RecurringTemplatesModal
        open={templatesOpen}
        onClose={() => setTemplatesOpen(false)}
        accounts={accounts}
        categories={categories}
        onCreated={() => {
          applyStep("recurring");
          router.refresh();
        }}
      />
    </div>
  );
}
