"use client";

import { PlusIcon } from "@heroicons/react/24/outline";
import { useState } from "react";
import { AppShell } from "@/components/AppShell";
import { useModal } from "@/components/Modal";
import { formatCOP, todayInBogota, toNumber } from "@/lib/format";
import { apiFetch, useData } from "@/lib/use-data";
import type { AccountType } from "@/lib/types";

const TYPES: Array<{ value: AccountType; label: string }> = [
  { value: "cash", label: "Efectivo" },
  { value: "debit", label: "Tarjeta débito" },
  { value: "credit", label: "Tarjeta crédito" },
  { value: "wallet", label: "Billetera digital" },
  { value: "savings", label: "Ahorros / inversión" },
];

export default function CuentasPage() {
  const { data, loading, error, refresh } = useData();
  const modal = useModal();
  const [busy, setBusy] = useState(false);
  const [accForm, setAccForm] = useState({
    name: "",
    type: "cash" as AccountType,
    initial_balance: "",
    credit_limit: "",
    due_day: "",
    color: "#059669",
  });
  const [transfer, setTransfer] = useState({
    from: "",
    to: "",
    amount: "",
    description: "Transferencia entre cuentas",
  });

  if (loading && !data) return <AppShell><p className="text-xs text-muted">Cargando…</p></AppShell>;
  if (error && !data) return <AppShell><p className="text-xs text-negative">{error}</p></AppShell>;
  if (!data) return null;

  const { accounts } = data;
  const total = accounts.reduce((s, a) => s + toNumber(a.balance), 0);

  async function createAccount(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const name = accForm.name;
    try {
      await apiFetch("/api/accounts", "POST", {
        name: accForm.name,
        type: accForm.type,
        color: accForm.color,
        initial_balance: Number(accForm.initial_balance || 0),
        credit_limit: accForm.credit_limit ? Number(accForm.credit_limit) : null,
        due_day: accForm.due_day ? Number(accForm.due_day) : null,
      });
      setAccForm({ name: "", type: "cash", initial_balance: "", credit_limit: "", due_day: "", color: "#059669" });
      await refresh();
      await modal.alert({ title: "Cuenta creada", message: name, tone: "success" });
    } catch (err) {
      await modal.alert({
        title: "No se pudo crear la cuenta",
        message: err instanceof Error ? err.message : "Inténtalo de nuevo.",
        tone: "danger",
      });
    } finally {
      setBusy(false);
    }
  }

  async function makeTransfer(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch("/api/transactions", "POST", {
        type: "transfer",
        amount: Number(transfer.amount),
        description: transfer.description,
        occurred_on: todayInBogota(),
        account_id: transfer.from,
        to_account_id: transfer.to,
      });
      setTransfer({ ...transfer, amount: "" });
      await refresh();
      await modal.alert({ title: "Transferencia registrada", tone: "success" });
    } catch (err) {
      await modal.alert({
        title: "No se pudo registrar la transferencia",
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
        <div className="page-header">
          <div>
            <h1 className="page-title">Cuentas</h1>
            <p className="page-subtitle">Los saldos se calculan a partir de tus movimientos</p>
          </div>
          <div className="text-right">
            <div className="text-[10px] text-muted uppercase">Saldo total</div>
            <div className="text-base font-bold text-ink">{formatCOP(total)}</div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {accounts.map((a) => (
            <div key={a.id} className="card p-3">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: a.color }} />
                <span className="font-semibold text-xs text-ink">{a.name}</span>
                <span className="ml-auto text-[9px] uppercase tracking-wide text-faint">
                  {TYPES.find((t) => t.value === a.type)?.label}
                </span>
              </div>
              <div className="kpi-value mt-2">{formatCOP(a.balance)}</div>
              {a.type === "credit" && a.credit_limit && (
                <div className="text-[11px] text-muted mt-1">
                  Cupo {formatCOP(a.credit_limit)} · disponible {formatCOP(toNumber(a.credit_limit) + toNumber(a.balance))}
                </div>
              )}
              {a.due_day && <div className="text-[11px] text-faint mt-0.5">Día de pago: {a.due_day}</div>}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
          <form onSubmit={makeTransfer} className="card p-3 space-y-2.5">
            <h2 className="section-title">Transferencia entre cuentas</h2>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="label">Desde</label>
                <select className="select" required value={transfer.from} onChange={(e) => setTransfer({ ...transfer, from: e.target.value })}>
                  <option value="">Selecciona…</option>
                  {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </div>
              <div>
                <label className="label">Hacia</label>
                <select className="select" required value={transfer.to} onChange={(e) => setTransfer({ ...transfer, to: e.target.value })}>
                  <option value="">Selecciona…</option>
                  {accounts.filter((a) => a.id !== transfer.from).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="label">Monto (COP)</label>
                <input className="input" type="number" min="1" required value={transfer.amount} onChange={(e) => setTransfer({ ...transfer, amount: e.target.value })} />
              </div>
              <div>
                <label className="label">Descripción</label>
                <input className="input" value={transfer.description} onChange={(e) => setTransfer({ ...transfer, description: e.target.value })} />
              </div>
            </div>
            <button className="btn btn-primary" disabled={busy}>Registrar transferencia</button>
          </form>

          <form onSubmit={createAccount} className="card p-3 space-y-2.5">
            <h2 className="section-title">Nueva cuenta</h2>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="label">Nombre</label>
                <input className="input" required value={accForm.name} onChange={(e) => setAccForm({ ...accForm, name: e.target.value })} placeholder="Ej. Bancolombia" />
              </div>
              <div>
                <label className="label">Tipo</label>
                <select className="select" value={accForm.type} onChange={(e) => setAccForm({ ...accForm, type: e.target.value as AccountType })}>
                  {TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                </select>
              </div>
              <div>
                <label className="label">Saldo inicial (COP)</label>
                <input className="input" type="number" value={accForm.initial_balance} onChange={(e) => setAccForm({ ...accForm, initial_balance: e.target.value })} />
              </div>
              <div>
                <label className="label">Color</label>
                <input className="input h-[34px] p-1" type="color" value={accForm.color} onChange={(e) => setAccForm({ ...accForm, color: e.target.value })} />
              </div>
              {accForm.type === "credit" && (
                <>
                  <div>
                    <label className="label">Cupo (COP)</label>
                    <input className="input" type="number" value={accForm.credit_limit} onChange={(e) => setAccForm({ ...accForm, credit_limit: e.target.value })} />
                  </div>
                  <div>
                    <label className="label">Día límite de pago (1-28)</label>
                    <input className="input" type="number" min="1" max="28" value={accForm.due_day} onChange={(e) => setAccForm({ ...accForm, due_day: e.target.value })} />
                  </div>
                </>
              )}
            </div>
            <button className="btn btn-ghost" disabled={busy}>
              <PlusIcon className="h-3.5 w-3.5" />
              Crear cuenta
            </button>
          </form>
        </div>
      </div>
    </AppShell>
  );
}
