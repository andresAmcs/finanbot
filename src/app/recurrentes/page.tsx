"use client";

import { ArrowPathIcon, BanknotesIcon, ClockIcon, PencilSquareIcon } from "@heroicons/react/24/outline";
import { useState } from "react";
import { AppShell } from "@/components/AppShell";
import { LoanCalculatorModal } from "@/components/LoanCalculatorModal";
import { useModal } from "@/components/Modal";
import { RecurringRuleEditModal } from "@/components/RecurringRuleEditModal";
import { RecurringTemplatesModal } from "@/components/RecurringTemplatesModal";
import { formatCOP, formatDateHuman, todayInBogota } from "@/lib/format";
import { formatDaysOfMonth, nextDueFor, normalizeDaysOfMonth } from "@/lib/recurrence";
import { apiFetch, useData } from "@/lib/use-data";
import type { Frequency, RecurringRuleRow } from "@/lib/types";

export default function RecurrentesPage() {
  const { data, loading, error, refresh } = useData();
  const modal = useModal();
  const [busy, setBusy] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [editing, setEditing] = useState<RecurringRuleRow | null>(null);
  const [loanRule, setLoanRule] = useState<RecurringRuleRow | null>(null);
  const [form, setForm] = useState({
    name: "",
    type: "expense" as "expense" | "income",
    amount: "",
    account_id: "",
    category_id: "",
    frequency: "monthly" as Frequency,
    days_of_month: "1",
    next_due: todayInBogota(),
    confirm_before_posting: true,
  });

  if (loading && !data) return <AppShell><p className="text-xs text-muted">Cargando…</p></AppShell>;
  if (error && !data) return <AppShell><p className="text-xs text-negative">{error}</p></AppShell>;
  if (!data) return null;

  const { recurring, accounts, categories } = data;
  const accountName = (id: string) => accounts.find((a) => a.id === id)?.name || "—";
  const categoryName = (id: string | null) => categories.find((c) => c.id === id)?.name || "—";
  const ruleSchedule = (r: RecurringRuleRow) => {
    if (r.frequency !== "monthly") return r.frequency;
    const days = normalizeDaysOfMonth(
      r.days_of_month && r.days_of_month.length ? r.days_of_month : r.day_of_month ? [r.day_of_month] : [],
    );
    if (days.length > 1) return `mensual · días ${formatDaysOfMonth(days)}`;
    if (days.length === 1) return `mensual · día ${days[0]}`;
    return "mensual";
  };

  async function create(e: React.FormEvent) {
    e.preventDefault();
    const days = form.frequency === "monthly" ? normalizeDaysOfMonth(form.days_of_month) : [];
    if (form.frequency === "monthly" && !days.length) {
      await modal.alert({
        title: "Día de pago inválido",
        message: "Ingresa al menos un día entre 1 y 28 (ej. 1, 15).",
        tone: "danger",
      });
      return;
    }
    setBusy(true);
    const name = form.name;
    try {
      await apiFetch("/api/recurring", "POST", {
        name: form.name,
        type: form.type,
        amount: Number(form.amount),
        account_id: form.account_id,
        category_id: form.category_id || null,
        frequency: form.frequency,
        day_of_month: form.frequency === "monthly" ? days[0] : null,
        days_of_month: form.frequency === "monthly" ? days : [],
        next_due: form.next_due,
        confirm_before_posting: form.confirm_before_posting,
      });
      setForm({ ...form, name: "", amount: "" });
      await refresh();
      await modal.alert({ title: "Regla recurrente creada", message: name, tone: "success" });
    } catch (err) {
      await modal.alert({
        title: "No se pudo crear la regla",
        message: err instanceof Error ? err.message : "Inténtalo de nuevo.",
        tone: "danger",
      });
    } finally {
      setBusy(false);
    }
  }

  async function toggle(id: string, active: boolean) {
    try {
      await apiFetch("/api/recurring", "PATCH", { id, active });
      await refresh();
    } catch (err) {
      await modal.alert({
        title: "No se pudo actualizar la regla",
        message: err instanceof Error ? err.message : "Inténtalo de nuevo.",
        tone: "danger",
      });
    }
  }

  async function remove(id: string, name: string) {
    const confirmed = await modal.confirm({
      title: "Eliminar regla recurrente",
      message: `¿Eliminar "${name}"? Esta acción no se puede deshacer.`,
      confirmLabel: "Eliminar",
      tone: "danger",
    });
    if (!confirmed) return;
    try {
      await apiFetch(`/api/recurring?id=${id}`, "DELETE");
      await refresh();
      await modal.alert({ title: "Regla eliminada", message: name, tone: "success" });
    } catch (err) {
      await modal.alert({
        title: "No se pudo eliminar la regla",
        message: err instanceof Error ? err.message : "Inténtalo de nuevo.",
        tone: "danger",
      });
    }
  }

  const visibleCats = categories.filter((c) => c.kind === form.type);

  return (
    <AppShell userName={data.user.first_name}>
      <div className="page">
        <div className="page-header">
          <div>
            <h1 className="page-title">Gastos e ingresos recurrentes</h1>
            <p className="page-subtitle">El bot te avisa antes de registrarlos y tú confirmas con un botón</p>
          </div>
          <button type="button" onClick={() => setTemplatesOpen(true)} className="btn btn-primary">
            <ArrowPathIcon className="h-3.5 w-3.5" />
            Plantillas rápidas
          </button>
        </div>

        <div className="card divide-y divide-line">
          {recurring.map((r) => (
            <div key={r.id} className="p-3 flex flex-wrap items-center gap-3">
              <div className="flex-1 min-w-48">
                <div className="font-semibold text-xs text-ink">
                  {r.name}{" "}
                  {!r.active && (
                    <span className="text-[10px] text-muted inline-flex items-center gap-1">
                      Pausado
                    </span>
                  )}
                  {r.pending_confirmation && (
                    <span className="text-[10px] text-warning inline-flex items-center gap-1">
                      <ClockIcon className="h-3 w-3" />
                      Pendiente
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-muted mt-0.5">
                  {categoryName(r.category_id)} · {accountName(r.account_id)} · {ruleSchedule(r)} · próx. {formatDateHuman(r.next_due)}
                </div>
              </div>
              <div className="font-bold text-xs text-ink">{formatCOP(r.amount)}</div>
              <div className="flex items-center gap-1.5 flex-wrap">
                <button onClick={() => setEditing(r)} className="btn btn-ghost btn-xs">
                  <PencilSquareIcon className="h-3 w-3" />
                  Editar
                </button>
                <button onClick={() => setLoanRule(r)} className="btn btn-ghost btn-xs">
                  <BanknotesIcon className="h-3 w-3" />
                  A préstamo
                </button>
                <button onClick={() => void toggle(r.id, !r.active)} className="btn btn-ghost btn-xs">
                  {r.active ? "Pausar" : "Activar"}
                </button>
                <button onClick={() => void remove(r.id, r.name)} className="btn btn-danger btn-xs">Eliminar</button>
              </div>
            </div>
          ))}
          {recurring.length === 0 && <p className="p-4 text-xs text-muted">Todavía no tienes reglas recurrentes.</p>}
        </div>

        <form onSubmit={create} className="card p-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          <div className="col-span-full">
            <h2 className="section-title">Nueva regla</h2>
          </div>
          <div>
            <label className="label">Nombre</label>
            <input className="input" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Ej. Arriendo, Nómina, Netflix" />
          </div>
          <div>
            <label className="label">Tipo</label>
            <select className="select" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as "expense" | "income", category_id: "" })}>
              <option value="expense">Gasto</option>
              <option value="income">Ingreso</option>
            </select>
          </div>
          <div>
            <label className="label">Monto (COP)</label>
            <input className="input" type="number" min="1" required value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
          </div>
          <div>
            <label className="label">Cuenta</label>
            <select className="select" required value={form.account_id} onChange={(e) => setForm({ ...form, account_id: e.target.value })}>
              <option value="">Selecciona…</option>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </div>
          <div>
            <label className="label">Categoría</label>
            <select className="select" value={form.category_id} onChange={(e) => setForm({ ...form, category_id: e.target.value })}>
              <option value="">Sin categoría</option>
              {visibleCats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div>
            <label className="label">Frecuencia</label>
            <select
              className="select"
              value={form.frequency}
              onChange={(e) => {
                const frequency = e.target.value as Frequency;
                const days = normalizeDaysOfMonth(form.days_of_month);
                setForm({
                  ...form,
                  frequency,
                  next_due: frequency === "monthly" && days.length ? nextDueFor("monthly", days) : form.next_due,
                });
              }}
            >
              <option value="weekly">Semanal</option>
              <option value="biweekly">Quincenal</option>
              <option value="monthly">Mensual</option>
              <option value="yearly">Anual</option>
            </select>
          </div>
          {form.frequency === "monthly" && (
            <div>
              <label className="label">Días de pago (1-28, ej. 1, 15)</label>
              <input
                className="input"
                required
                value={form.days_of_month}
                onChange={(e) => {
                  const value = e.target.value;
                  const days = normalizeDaysOfMonth(value);
                  setForm({
                    ...form,
                    days_of_month: value,
                    next_due: days.length ? nextDueFor("monthly", days) : form.next_due,
                  });
                }}
                placeholder="1, 15"
              />
            </div>
          )}
          <div>
            <label className="label">Próxima fecha</label>
            <input className="input" type="date" required value={form.next_due} onChange={(e) => setForm({ ...form, next_due: e.target.value })} />
          </div>
          <div className="col-span-full flex items-center gap-2 text-xs text-ink">
            <input id="confirm" type="checkbox" checked={form.confirm_before_posting} onChange={(e) => setForm({ ...form, confirm_before_posting: e.target.checked })} />
            <label htmlFor="confirm">Preguntar antes de registrar en Telegram (recomendado)</label>
          </div>
          <div className="col-span-full">
            <button className="btn btn-primary" disabled={busy}>Crear regla</button>
          </div>
        </form>
      </div>

      <RecurringTemplatesModal
        open={templatesOpen}
        onClose={() => setTemplatesOpen(false)}
        accounts={accounts}
        categories={categories}
        onCreated={refresh}
      />
      <RecurringRuleEditModal
        open={editing !== null}
        rule={editing}
        accounts={accounts}
        categories={categories}
        onClose={() => setEditing(null)}
        onSaved={refresh}
      />
      <LoanCalculatorModal
        open={loanRule !== null}
        mode="create"
        onClose={() => setLoanRule(null)}
        accounts={accounts}
        categories={categories}
        onCreated={refresh}
        convertFromRule={loanRule}
      />
    </AppShell>
  );
}
