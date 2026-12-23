"use client";

import { useState } from "react";
import { AppShell } from "@/components/AppShell";
import { formatCOP, monthStart, toNumber, todayInBogota } from "@/lib/format";
import { apiFetch, useData } from "@/lib/use-data";

export default function PresupuestosPage() {
  const { data, loading, error, refresh } = useData();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [globalBudget, setGlobalBudget] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [newBudget, setNewBudget] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  if (loading && !data) return <AppShell><p className="text-sm text-slate-500">Cargando…</p></AppShell>;
  if (error && !data) return <AppShell><p className="text-sm text-rose-600">{error}</p></AppShell>;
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

  async function saveBudget(id: string) {
    const value = Number(drafts[id] ?? 0);
    setBusy(true);
    try {
      await apiFetch("/api/categories", "PATCH", { id, budget_monthly: Math.max(0, value) });
      setNotice("Presupuesto guardado");
      await refresh();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Error");
    } finally {
      setBusy(false);
    }
  }

  async function saveGlobal() {
    setBusy(true);
    try {
      await apiFetch("/api/settings", "PATCH", { global_budget: Math.max(0, Number(globalValue || 0)) });
      setNotice("Presupuesto global guardado");
      await refresh();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Error");
    } finally {
      setBusy(false);
    }
  }

  async function createCategory(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch("/api/categories", "POST", {
        name: newName,
        kind: "expense",
        budget_monthly: Math.max(0, Number(newBudget || 0)),
        color: "#64748b",
      });
      setNewName("");
      setNewBudget("");
      setNotice("Categoría creada");
      await refresh();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppShell userName={data.user.first_name}>
      <div className="space-y-5">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Presupuestos</h1>
          <p className="text-sm text-slate-500">Límites mensuales en COP · el bot te avisará al {user.settings.budget_alert_pct}% y al superarlos</p>
        </div>

        {notice && <div className="text-sm text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">{notice}</div>}

        <div className="card p-5 flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-56">
            <label className="label">Presupuesto global mensual (0 = sin límite)</label>
            <input className="input" type="number" min="0" value={globalValue} onChange={(e) => setGlobalBudget(e.target.value)} />
          </div>
          <button onClick={saveGlobal} disabled={busy} className="btn btn-primary">Guardar global</button>
          <div className="w-full text-xs text-slate-500">
            Gastado este mes: <strong>{formatCOP(totalExpense)}</strong>
            {toNumber(globalValue) > 0 && ` de ${formatCOP(Number(globalValue))} (${Math.round((totalExpense / Number(globalValue)) * 100)}%)`}
          </div>
        </div>

        <div className="card divide-y divide-slate-100">
          {expenseCats.map((c) => {
            const budget = toNumber(c.budget_monthly);
            const used = spent.get(c.id) || 0;
            const pct = budget > 0 ? Math.round((used / budget) * 100) : 0;
            const draft = drafts[c.id] ?? String(budget);
            return (
              <div key={c.id} className="p-4 flex flex-wrap items-center gap-4">
                <div className="flex-1 min-w-52">
                  <div className="flex items-center justify-between text-sm mb-1.5">
                    <span className="font-medium flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: c.color }} />
                      {c.name}
                    </span>
                    <span className={`text-xs ${budget > 0 && used > budget ? "text-rose-600 font-semibold" : "text-slate-500"}`}>
                      {formatCOP(used)} {budget > 0 ? `/ ${formatCOP(budget)} (${pct}%)` : "· sin límite"}
                    </span>
                  </div>
                  {budget > 0 && (
                    <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${used > budget ? "bg-rose-500" : pct >= 80 ? "bg-amber-500" : "bg-emerald-500"}`}
                        style={{ width: `${Math.min(100, pct)}%` }}
                      />
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <input
                    className="input w-32"
                    type="number"
                    min="0"
                    value={draft}
                    onChange={(e) => setDrafts({ ...drafts, [c.id]: e.target.value })}
                    aria-label={`Presupuesto de ${c.name}`}
                  />
                  <button onClick={() => saveBudget(c.id)} disabled={busy} className="btn btn-ghost">Guardar</button>
                </div>
              </div>
            );
          })}
        </div>

        <form onSubmit={createCategory} className="card p-5 flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-48">
            <label className="label">Nueva categoría de gasto</label>
            <input className="input" required value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Ej. Mascotas" />
          </div>
          <div className="w-40">
            <label className="label">Presupuesto mensual</label>
            <input className="input" type="number" min="0" value={newBudget} onChange={(e) => setNewBudget(e.target.value)} />
          </div>
          <button className="btn btn-ghost" disabled={busy}>+ Crear categoría</button>
        </form>
      </div>
    </AppShell>
  );
}
