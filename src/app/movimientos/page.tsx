"use client";

import {
  ArrowDownTrayIcon,
  ArrowsRightLeftIcon,
  ArrowUpTrayIcon,
  PencilSquareIcon,
  PlusIcon,
  TrashIcon,
} from "@heroicons/react/24/outline";
import { useState } from "react";
import { AppShell } from "@/components/AppShell";
import { ImportModal } from "@/components/ImportModal";
import { useModal } from "@/components/Modal";
import { MovementFormModal } from "@/components/MovementFormModal";
import { formatCOP, formatDateHuman, todayInBogota, toNumber } from "@/lib/format";
import { apiFetch, useData } from "@/lib/use-data";
import type { TransactionRow } from "@/lib/types";

export default function MovimientosPage() {
  const { data, loading, error, refresh } = useData();
  const modal = useModal();
  const [month, setMonth] = useState(todayInBogota().slice(0, 7));
  const [typeFilter, setTypeFilter] = useState("all");
  const [catFilter, setCatFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<TransactionRow | null>(null);
  const [importOpen, setImportOpen] = useState(false);

  if (loading && !data) return <AppShell><p className="text-xs text-muted">Cargando…</p></AppShell>;
  if (error && !data) return <AppShell><p className="text-xs text-negative">{error}</p></AppShell>;
  if (!data) return null;

  const { accounts, categories, transactions } = data;
  const accountName = (id: string) => accounts.find((a) => a.id === id)?.name || "—";
  const categoryName = (id: string | null) => categories.find((c) => c.id === id)?.name || "—";

  const filtered = transactions.filter((t) => {
    if (month && !t.occurred_on.startsWith(month)) return false;
    if (typeFilter !== "all" && t.type !== typeFilter) return false;
    if (catFilter !== "all" && t.category_id !== catFilter) return false;
    if (search && !`${t.description} ${categoryName(t.category_id)} ${accountName(t.account_id)}`.toLowerCase().includes(search.toLowerCase())) {
      return false;
    }
    return true;
  });

  const totalFiltered =
    filtered.filter((t) => t.type === "income").reduce((s, t) => s + toNumber(t.amount), 0) -
    filtered.filter((t) => t.type === "expense").reduce((s, t) => s + toNumber(t.amount), 0);

  async function remove(tx: TransactionRow) {
    const confirmed = await modal.confirm({
      title: "Eliminar movimiento",
      message: `¿Eliminar "${tx.description}" por ${formatCOP(tx.amount)}? Esta acción no se puede deshacer.`,
      confirmLabel: "Eliminar",
      tone: "danger",
    });
    if (!confirmed) return;
    try {
      await apiFetch(`/api/transactions?id=${tx.id}`, "DELETE");
      await refresh();
      await modal.alert({ title: "Movimiento eliminado", message: tx.description, tone: "success" });
    } catch (err) {
      await modal.alert({
        title: "No se pudo eliminar",
        message: err instanceof Error ? err.message : "Inténtalo de nuevo.",
        tone: "danger",
      });
    }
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

  return (
    <AppShell userName={data.user.first_name}>
      <div className="page">
        <div className="page-header">
          <div>
            <h1 className="page-title">Movimientos</h1>
            <p className="page-subtitle">{filtered.length} resultados · registrados por chat o por web</p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button onClick={() => setImportOpen(true)} className="btn btn-ghost">
              <ArrowUpTrayIcon className="h-3.5 w-3.5" />
              Importar
            </button>
            <button onClick={exportCsv} className="btn btn-ghost">
              <ArrowDownTrayIcon className="h-3.5 w-3.5" />
              Exportar CSV
            </button>
            <button
              onClick={() => {
                setEditing(null);
                setFormOpen(true);
              }}
              className="btn btn-primary"
            >
              <PlusIcon className="h-3.5 w-3.5" />
              Nuevo
            </button>
          </div>
        </div>

        <div className="card p-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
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
              {categories.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Buscar</label>
            <input
              className="input"
              placeholder="Descripción, cuenta…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>

        <div className="card overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="table-head">
              <tr>
                <th className="text-left font-semibold px-2.5 py-2">Fecha</th>
                <th className="text-left font-semibold px-2.5 py-2">Descripción</th>
                <th className="text-left font-semibold px-2.5 py-2">Categoría</th>
                <th className="text-left font-semibold px-2.5 py-2">Cuenta</th>
                <th className="text-right font-semibold px-2.5 py-2">Monto</th>
                <th className="text-left font-semibold px-2.5 py-2">Origen</th>
                <th className="px-2.5 py-2"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {filtered.map((t) => (
                <tr key={t.id} className="hover:bg-elevated/60">
                  <td className="px-2.5 py-1.5 whitespace-nowrap text-muted">{formatDateHuman(t.occurred_on)}</td>
                  <td className="px-2.5 py-1.5 font-medium text-ink">{t.description}</td>
                  <td className="px-2.5 py-1.5 text-muted">{categoryName(t.category_id)}</td>
                  <td className="px-2.5 py-1.5 text-muted">
                    {accountName(t.account_id)}
                    {t.to_account_id ? ` → ${accountName(t.to_account_id)}` : ""}
                  </td>
                  <td
                    className={`px-2.5 py-1.5 text-right font-semibold whitespace-nowrap ${
                      t.type === "income" ? "text-positive" : t.type === "transfer" ? "text-muted" : "text-ink"
                    }`}
                  >
                    {t.type === "transfer" ? (
                      <ArrowsRightLeftIcon className="inline h-3 w-3 align-text-bottom" />
                    ) : t.type === "income" ? (
                      "+"
                    ) : (
                      "−"
                    )}{" "}
                    {formatCOP(t.amount)}
                  </td>
                  <td className="px-2.5 py-1.5 text-[10px] text-faint">{t.source}</td>
                  <td className="px-2.5 py-1.5 text-right whitespace-nowrap">
                    <div className="flex justify-end gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setEditing(t);
                          setFormOpen(true);
                        }}
                        className="btn btn-ghost btn-xs"
                      >
                        <PencilSquareIcon className="h-3 w-3" />
                        Editar
                      </button>
                      <button type="button" onClick={() => void remove(t)} className="btn btn-danger btn-xs">
                        <TrashIcon className="h-3 w-3" />
                        Eliminar
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-3 py-6 text-center text-xs text-muted">
                    Sin movimientos para estos filtros
                  </td>
                </tr>
              )}
            </tbody>
            <tfoot className="border-t border-line bg-elevated text-xs font-semibold">
              <tr>
                <td colSpan={4} className="px-2.5 py-2 text-muted">Total filtrado</td>
                <td className="px-2.5 py-2 text-right text-ink">{formatCOP(totalFiltered)}</td>
                <td colSpan={2}></td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      <MovementFormModal
        open={formOpen}
        mode={editing ? "edit" : "create"}
        transaction={editing}
        accounts={accounts}
        categories={categories}
        onClose={() => {
          setFormOpen(false);
          setEditing(null);
        }}
        onSaved={refresh}
      />
      <ImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={refresh}
      />
    </AppShell>
  );
}
