"use client";

import Link from "next/link";
import { useState } from "react";
import { AppShell } from "@/components/AppShell";
import { formatCOP, formatDateHuman, todayInBogota, toNumber } from "@/lib/format";
import { apiFetch, useData } from "@/lib/use-data";
import type { TransactionType } from "@/lib/types";

export default function MovimientosPage() {
  const { data, loading, error, refresh } = useData();
  const [month, setMonth] = useState(todayInBogota().slice(0, 7));
  const [typeFilter, setTypeFilter] = useState("all");
  const [catFilter, setCatFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState("");
  const [form, setForm] = useState({
    type: "expense" as TransactionType,
    amount: "",
    description: "",
    occurred_on: todayInBogota(),
    account_id: "",
    to_account_id: "",
    category_id: "",
  });

  if (loading && !data) return <AppShell><p className="text-sm text-slate-500">Cargando…</p></AppShell>;
  if (error && !data) return <AppShell><p className="text-sm text-rose-600">{error}</p></AppShell>;
  if (!data) return null;

  const { accounts, categories, transactions } = data;
  const accountName = (id: string) => accounts.find((a) => a.id === id)?.name || "—";
  const categoryName = (id: string | null) => categories.find((c) => c.id === id)?.name || "—";

  const filtered = transactions.filter((t) => {
    if (month && !t.occurred_on.startsWith(month)) return false;
    if (typeFilter !== "all" && t.type !== typeFilter) return false;
    if (catFilter !== "all" && t.category_id !== catFilter) return false;
    if (search && !`${t.description} ${categoryName(t.category_id)} ${accountName(t.account_id)}`.toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  });

  function openForm() {
    setForm({
      type: "expense",
      amount: "",
      description: "",
      occurred_on: todayInBogota(),
      account_id: accounts[0]?.id || "",
      to_account_id: accounts[1]?.id || "",
      category_id: categories.find((c) => c.kind === "expense")?.id || "",
    });
    setFormError("");
    setShowForm(true);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFormError("");
    try {
      await apiFetch("/api/transactions", "POST", {
        type: form.type,
        amount: Number(form.amount),
        description: form.description,
        occurred_on: form.occurred_on,
        account_id: form.account_id,
        to_account_id: form.type === "transfer" ? form.to_account_id : null,
        category_id: form.type === "transfer" ? null : form.category_id || null,
      });
      setShowForm(false);
      await refresh();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Error");
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    if (!confirm("¿Eliminar este movimiento?")) return;
    await apiFetch(`/api/transactions?id=${id}`, "DELETE");
    await refresh();
  }

  function exportCsv() {
    const header = ["Fecha", "Tipo", "Descripción", "Categoría", "Cuenta", "Monto COP", "Origen"];
    const rows = filtered.map((t) => [
      t.occurred_on,
      t.type,
      `"${t.description.replace(/"/g, '""')}"`,
      categoryName(t.category_id),
      accountName(t.account_id),
      Number(t.amount),
      t.source,
    ]);
    const csv = [header.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `movimientos-${month || "todos"}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const visibleCategories = categories.filter((c) =>
    form.type === "transfer" ? false : c.kind === (form.type === "income" ? "income" : "expense"),
  );

  return (
    <AppShell userName={data.user.first_name}>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Movimientos</h1>
            <p className="text-sm text-slate-500">{filtered.length} resultados · registrados por chat o por web</p>
          </div>
          <div className="flex gap-2">
            <Link href="/importar" className="btn btn-ghost">📥 Importar</Link>
            <button onClick={exportCsv} className="btn btn-ghost">⬇ Exportar CSV</button>
            <button onClick={openForm} className="btn btn-primary">+ Nuevo</button>
          </div>
        </div>

        <div className="card p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="label">Mes</label>
            <input type="month" className="input" value={month} onChange={(e) => setMonth(e.target.value)} />
          </div>
          <div>
            <label className="label">Tipo</label>
            <select className="select" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
              <option value="all">Todos</option>
              <option value="expense">Gastos</option>
              <option value="income">Ingresos</option>
              <option value="transfer">Transferencias</option>
            </select>
          </div>
          <div>
            <label className="label">Categoría</label>
            <select className="select" value={catFilter} onChange={(e) => setCatFilter(e.target.value)}>
              <option value="all">Todas</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div>
            <label className="label">Buscar</label>
            <input className="input" placeholder="Descripción, cuenta…" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
        </div>

        {showForm && (
          <form onSubmit={submit} className="card p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div className="col-span-full flex items-center justify-between">
              <h2 className="font-semibold text-sm">Nuevo movimiento</h2>
              <button type="button" onClick={() => setShowForm(false)} className="text-slate-400 hover:text-slate-700">✕</button>
            </div>
            <div>
              <label className="label">Tipo</label>
              <select className="select" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as TransactionType })}>
                <option value="expense">Gasto</option>
                <option value="income">Ingreso</option>
                <option value="transfer">Transferencia</option>
              </select>
            </div>
            <div>
              <label className="label">Monto (COP)</label>
              <input className="input" type="number" min="1" step="1" required value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
            </div>
            <div>
              <label className="label">Fecha</label>
              <input className="input" type="date" required value={form.occurred_on} onChange={(e) => setForm({ ...form, occurred_on: e.target.value })} />
            </div>
            <div className="sm:col-span-2">
              <label className="label">Descripción</label>
              <input className="input" required value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Ej. Café" />
            </div>
            <div>
              <label className="label">Cuenta {form.type === "transfer" ? "origen" : ""}</label>
              <select className="select" required value={form.account_id} onChange={(e) => setForm({ ...form, account_id: e.target.value })}>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </div>
            {form.type === "transfer" ? (
              <div>
                <label className="label">Cuenta destino</label>
                <select className="select" required value={form.to_account_id} onChange={(e) => setForm({ ...form, to_account_id: e.target.value })}>
                  {accounts.filter((a) => a.id !== form.account_id).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </div>
            ) : (
              <div>
                <label className="label">Categoría</label>
                <select className="select" value={form.category_id} onChange={(e) => setForm({ ...form, category_id: e.target.value })}>
                  {visibleCategories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
            )}
            <div className="col-span-full flex items-center gap-3">
              <button className="btn btn-primary" disabled={busy}>Guardar</button>
              {formError && <span className="text-xs text-rose-600">{formError}</span>}
            </div>
          </form>
        )}

        <div className="card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="text-left font-semibold px-4 py-3">Fecha</th>
                <th className="text-left font-semibold px-4 py-3">Descripción</th>
                <th className="text-left font-semibold px-4 py-3">Categoría</th>
                <th className="text-left font-semibold px-4 py-3">Cuenta</th>
                <th className="text-right font-semibold px-4 py-3">Monto</th>
                <th className="text-left font-semibold px-4 py-3">Origen</th>
                <th className="px-4 py-3"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((t) => (
                <tr key={t.id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-2.5 whitespace-nowrap text-slate-600">{formatDateHuman(t.occurred_on)}</td>
                  <td className="px-4 py-2.5 font-medium">{t.description}</td>
                  <td className="px-4 py-2.5 text-slate-600">{categoryName(t.category_id)}</td>
                  <td className="px-4 py-2.5 text-slate-600">
                    {accountName(t.account_id)}{t.to_account_id ? ` → ${accountName(t.to_account_id)}` : ""}
                  </td>
                  <td className={`px-4 py-2.5 text-right font-semibold whitespace-nowrap ${t.type === "income" ? "text-emerald-600" : t.type === "transfer" ? "text-slate-500" : ""}`}>
                    {t.type === "income" ? "+" : t.type === "expense" ? "−" : "⇄"} {formatCOP(t.amount)}
                  </td>
                  <td className="px-4 py-2.5 text-xs text-slate-400">{t.source}</td>
                  <td className="px-4 py-2.5 text-right">
                    <button onClick={() => remove(t.id)} className="text-xs text-rose-500 hover:underline">Eliminar</button>
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr><td colSpan={7} className="px-4 py-8 text-center text-sm text-slate-500">Sin movimientos para estos filtros</td></tr>
              )}
            </tbody>
            <tfoot className="bg-slate-50 text-sm font-semibold">
              <tr>
                <td colSpan={4} className="px-4 py-3">Total filtrado</td>
                <td className="px-4 py-3 text-right">
                  {formatCOP(filtered.filter((t) => t.type === "income").reduce((s, t) => s + toNumber(t.amount), 0) - filtered.filter((t) => t.type === "expense").reduce((s, t) => s + toNumber(t.amount), 0))}
                </td>
                <td colSpan={2}></td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </AppShell>
  );
}
