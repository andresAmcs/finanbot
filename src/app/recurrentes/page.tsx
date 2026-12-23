"use client";

import { useState } from "react";
import { AppShell } from "@/components/AppShell";
import { formatCOP, formatDateHuman, todayInBogota } from "@/lib/format";
import { apiFetch, useData } from "@/lib/use-data";
import type { Frequency } from "@/lib/types";

export default function RecurrentesPage() {
  const { data, loading, error, refresh } = useData();
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    name: "",
    type: "expense" as "expense" | "income",
    amount: "",
    account_id: "",
    category_id: "",
    frequency: "monthly" as Frequency,
    next_due: todayInBogota(),
    confirm_before_posting: true,
  });

  if (loading && !data) return <AppShell><p className="text-sm text-slate-500">Cargando…</p></AppShell>;
  if (error && !data) return <AppShell><p className="text-sm text-rose-600">{error}</p></AppShell>;
  if (!data) return null;

  const { recurring, accounts, categories } = data;
  const accountName = (id: string) => accounts.find((a) => a.id === id)?.name || "—";
  const categoryName = (id: string | null) => categories.find((c) => c.id === id)?.name || "—";

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice("");
    try {
      await apiFetch("/api/recurring", "POST", {
        name: form.name,
        type: form.type,
        amount: Number(form.amount),
        account_id: form.account_id,
        category_id: form.category_id || null,
        frequency: form.frequency,
        next_due: form.next_due,
        confirm_before_posting: form.confirm_before_posting,
      });
      setForm({ ...form, name: "", amount: "" });
      setNotice("Regla recurrente creada");
      await refresh();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Error");
    } finally {
      setBusy(false);
    }
  }

  async function toggle(id: string, active: boolean) {
    await apiFetch("/api/recurring", "PATCH", { id, active });
    await refresh();
  }

  async function remove(id: string) {
    if (!confirm("¿Eliminar esta regla recurrente?")) return;
    await apiFetch(`/api/recurring?id=${id}`, "DELETE");
    await refresh();
  }

  const visibleCats = categories.filter((c) => c.kind === form.type);

  return (
    <AppShell userName={data.user.first_name}>
      <div className="space-y-5">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Gastos e ingresos recurrentes</h1>
          <p className="text-sm text-slate-500">El bot te avisa antes de registrarlos y tú confirmas con un botón</p>
        </div>
        {notice && <div className="text-sm text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">{notice}</div>}

        <div className="card divide-y divide-slate-100">
          {recurring.map((r) => (
            <div key={r.id} className="p-4 flex flex-wrap items-center gap-4">
              <div className="flex-1 min-w-52">
                <div className="font-semibold text-sm">{r.name} {r.pending_confirmation && <span className="text-xs text-amber-600">⏳ Pendiente</span>}</div>
                <div className="text-xs text-slate-500 mt-0.5">
                  {categoryName(r.category_id)} · {accountName(r.account_id)} · {r.frequency} · próx. {formatDateHuman(r.next_due)}
                </div>
              </div>
              <div className="font-bold text-sm">{formatCOP(r.amount)}</div>
              <div className="flex items-center gap-2">
                <button onClick={() => toggle(r.id, !r.active)} className="btn btn-ghost">
                  {r.active ? "Pausar" : "Activar"}
                </button>
                <button onClick={() => remove(r.id)} className="btn btn-danger">Eliminar</button>
              </div>
            </div>
          ))}
          {recurring.length === 0 && <p className="p-6 text-sm text-slate-500">Todavía no tienes reglas recurrentes.</p>}
        </div>

        <form onSubmit={create} className="card p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <div className="col-span-full">
            <h2 className="font-semibold text-sm">Nueva regla</h2>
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
            <select className="select" value={form.frequency} onChange={(e) => setForm({ ...form, frequency: e.target.value as Frequency })}>
              <option value="weekly">Semanal</option>
              <option value="biweekly">Quincenal</option>
              <option value="monthly">Mensual</option>
              <option value="yearly">Anual</option>
            </select>
          </div>
          <div>
            <label className="label">Próxima fecha</label>
            <input className="input" type="date" required value={form.next_due} onChange={(e) => setForm({ ...form, next_due: e.target.value })} />
          </div>
          <div className="col-span-full flex items-center gap-2 text-sm">
            <input id="confirm" type="checkbox" checked={form.confirm_before_posting} onChange={(e) => setForm({ ...form, confirm_before_posting: e.target.checked })} />
            <label htmlFor="confirm">Preguntar antes de registrar en Telegram (recomendado)</label>
          </div>
          <div className="col-span-full">
            <button className="btn btn-primary" disabled={busy}>Crear regla</button>
          </div>
        </form>
      </div>
    </AppShell>
  );
}
