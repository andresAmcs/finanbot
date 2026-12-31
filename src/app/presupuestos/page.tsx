"use client";

import { PlusIcon } from "@heroicons/react/24/outline";
import { useState } from "react";
import { AppShell } from "@/components/AppShell";
import { useModal } from "@/components/Modal";
import { formatCOP, monthStart, toNumber, todayInBogota } from "@/lib/format";
import { apiFetch, useData } from "@/lib/use-data";

export default function PresupuestosPage() {
  const { data, loading, error, refresh } = useData();
  const modal = useModal();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [globalBudget, setGlobalBudget] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [newBudget, setNewBudget] = useState("");
  const [busy, setBusy] = useState(false);

  if (loading && !data) return <AppShell><p className="text-xs text-muted">Cargando…</p></AppShell>;
  if (error && !data) return <AppShell><p className="text-xs text-negative">{error}</p></AppShell>;
  if (!data) return null;

  const { categories, transactions, user } = data;
  const month = todayInBogota().slice(0, 7);
  const spent = new Map<string, number>();
  for (const t of transactions) {
    if (t.type === "expense" && t.occurred_on >= monthStart(todayInBogota()) && t.category_id) {
      spent.set(t.category_id, (spent.get(t.category_id) || 0) + toNumber(t.amount));
    }
  }
  const totalExpense = transactions
    .filter((t) => t.type === "expense" && t.occurred_on.startsWith(month))
    .reduce((s, t) => s + toNumber(t.amount), 0);
  const expenseCats = categories.filter((c) => c.kind === "expense");
  const globalValue = globalBudget ?? String(user.settings.global_budget || "");

  async function saveBudget(id: string, name: string) {
    const value = Number(drafts[id] ?? 0);
    setBusy(true);
    try {
      await apiFetch("/api/categories", "PATCH", { id, budget_monthly: Math.max(0, value) });
      await refresh();
      await modal.alert({ title: "Presupuesto guardado", message: name, tone: "success" });
    } catch (err) {
      await modal.alert({
        title: "No se pudo guardar",
        message: err instanceof Error ? err.message : "Inténtalo de nuevo.",
        tone: "danger",
      });
    } finally {
      setBusy(false);
    }
  }

  async function saveGlobal() {
    setBusy(true);
    try {
      await apiFetch("/api/settings", "PATCH", { global_budget: Math.max(0, Number(globalValue || 0)) });
      await refresh();
      await modal.alert({ title: "Presupuesto global guardado", tone: "success" });
    } catch (err) {
      await modal.alert({
        title: "No se pudo guardar",
        message: err instanceof Error ? err.message : "Inténtalo de nuevo.",
        tone: "danger",
      });
    } finally {
      setBusy(false);
    }
  }

  async function createCategory(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const name = newName;
    try {
      await apiFetch("/api/categories", "POST", {
        name: newName,
        kind: "expense",
        budget_monthly: Math.max(0, Number(newBudget || 0)),
        color: "#64748b",
      });
      setNewName("");
      setNewBudget("");
      await refresh();
      await modal.alert({ title: "Categoría creada", message: name, tone: "success" });
    } catch (err) {
      await modal.alert({
        title: "No se pudo crear la categoría",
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
          <h1 className="page-title">Presupuestos</h1>
          <p className="page-subtitle">
            Límites mensuales en COP · el bot te avisará al {user.settings.budget_alert_pct}% y al superarlos
          </p>
        </div>

        <div className="card p-3 flex flex-wrap items-end gap-2.5">
          <div className="flex-1 min-w-48">
            <label className="label">Presupuesto global mensual (0 = sin límite)</label>
            <input className="input" type="number" min="0" value={globalValue} onChange={(e) => setGlobalBudget(e.target.value)} />
          </div>
          <button onClick={() => void saveGlobal()} disabled={busy} className="btn btn-primary">Guardar global</button>
          <div className="w-full text-[11px] text-muted">
            Gastado este mes: <strong className="text-ink">{formatCOP(totalExpense)}</strong>
            {toNumber(globalValue) > 0 && ` de ${formatCOP(Number(globalValue))} (${Math.round((totalExpense / Number(globalValue)) * 100)}%)`}
          </div>
        </div>

        <div className="card divide-y divide-line">
          {expenseCats.map((c) => {
            const budget = toNumber(c.budget_monthly);
            const used = spent.get(c.id) || 0;
            const pct = budget > 0 ? Math.round((used / budget) * 100) : 0;
            const draft = drafts[c.id] ?? String(budget);
            return (
              <div key={c.id} className="p-3 flex flex-wrap items-center gap-3">
                <div className="flex-1 min-w-48">
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span className="font-medium flex items-center gap-1.5 text-ink">
                      <span className="w-2 h-2 rounded-full" style={{ backgroundColor: c.color }} />
                      {c.name}
                    </span>
                    <span className={`text-[11px] ${budget > 0 && used > budget ? "text-negative font-semibold" : "text-muted"}`}>
                      {formatCOP(used)} {budget > 0 ? `/ ${formatCOP(budget)} (${pct}%)` : "· sin límite"}
                    </span>
                  </div>
                  {budget > 0 && (
                    <div className="h-1.5 rounded-sm bg-elevated overflow-hidden">
                      <div
                        className={`h-full ${used > budget ? "bg-negative" : pct >= 80 ? "bg-warning" : "bg-positive"}`}
                        style={{ width: `${Math.min(100, pct)}%` }}
                      />
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    className="input w-28"
                    type="number"
                    min="0"
                    value={draft}
                    onChange={(e) => setDrafts({ ...drafts, [c.id]: e.target.value })}
                    aria-label={`Presupuesto de ${c.name}`}
                  />
                  <button onClick={() => void saveBudget(c.id, c.name)} disabled={busy} className="btn btn-ghost btn-xs">Guardar</button>
                </div>
              </div>
            );
          })}
          {expenseCats.length === 0 && (
            <p className="p-4 text-xs text-muted">No tienes categorías de gasto todavía.</p>
          )}
        </div>

        <form onSubmit={createCategory} className="card p-3 flex flex-wrap items-end gap-2.5">
          <div className="flex-1 min-w-44">
            <label className="label">Nueva categoría de gasto</label>
            <input className="input" required value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Ej. Mascotas" />
          </div>
          <div className="w-36">
            <label className="label">Presupuesto mensual</label>
            <input className="input" type="number" min="0" value={newBudget} onChange={(e) => setNewBudget(e.target.value)} />
          </div>
          <button className="btn btn-ghost" disabled={busy}>
            <PlusIcon className="h-3.5 w-3.5" />
            Crear categoría
          </button>
        </form>
      </div>
    </AppShell>
  );
}
