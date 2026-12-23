"use client";

import Link from "next/link";
import { CategoryPie, DailyBars } from "@/components/Charts";
import { formatCOP, formatDateHuman, toNumber } from "@/lib/format";
import type { MonthlySnapshot } from "@/lib/repo";
import type { AccountRow, CategoryRow, TransactionRow } from "@/lib/types";

interface Props {
  userName: string;
  accounts: AccountRow[];
  categories: CategoryRow[];
  transactions: TransactionRow[];
  snapshot: MonthlySnapshot;
  globalBudget: number;
}

export function DashboardClient({ userName, accounts, categories, transactions, snapshot, globalBudget }: Props) {
  const totalBalance = accounts.reduce((sum, a) => sum + toNumber(a.balance), 0);
  const budgeted = categories.filter((c) => c.kind === "expense" && toNumber(c.budget_monthly) > 0);
  const spentByCat = new Map(snapshot.byCategory.map((c) => [c.name, c.amount]));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Hola, {userName} 👋</h1>
          <p className="text-sm text-slate-500">Panorama de tus finanzas en pesos colombianos</p>
        </div>
        <Link href="/movimientos" className="btn btn-primary">+ Nuevo movimiento</Link>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="card p-4">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Patrimonio en cuentas</div>
          <div className="kpi-value mt-1">{formatCOP(totalBalance)}</div>
          <div className="text-xs text-slate-400 mt-1">{accounts.length} cuentas activas</div>
        </div>
        <div className="card p-4">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Ingresos del mes</div>
          <div className="kpi-value mt-1 text-emerald-600">{formatCOP(snapshot.income)}</div>
        </div>
        <div className="card p-4">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Gastos del mes</div>
          <div className="kpi-value mt-1 text-orange-600">{formatCOP(snapshot.expense)}</div>
        </div>
        <div className="card p-4">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Balance del mes</div>
          <div className={`kpi-value mt-1 ${snapshot.net >= 0 ? "text-emerald-700" : "text-rose-600"}`}>
            {formatCOP(snapshot.net)}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="card p-5">
          <h2 className="font-semibold text-sm mb-3">Gastos por categoría</h2>
          <CategoryPie data={snapshot.byCategory} />
          <div className="mt-2 space-y-1.5">
            {snapshot.byCategory.slice(0, 6).map((c) => (
              <div key={c.name} className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: c.color }} />
                  {c.name}
                </span>
                <span className="font-semibold">{formatCOP(c.amount)}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="card p-5">
          <h2 className="font-semibold text-sm mb-3">Evolución diaria del mes</h2>
          <DailyBars data={snapshot.daily} />
          <div className="flex gap-4 text-xs text-slate-500 mt-2">
            <span><span className="inline-block w-2.5 h-2.5 rounded-sm bg-emerald-500 mr-1" />Ingresos</span>
            <span><span className="inline-block w-2.5 h-2.5 rounded-sm bg-orange-500 mr-1" />Gastos</span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="card p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-semibold text-sm">Presupuestos</h2>
            <Link href="/presupuestos" className="text-xs text-emerald-700 hover:underline">Editar</Link>
          </div>
          {budgeted.length === 0 && globalBudget <= 0 ? (
            <p className="text-sm text-slate-500">Aún no defines presupuestos. Ve a Presupuestos para crearlos.</p>
          ) : (
            <div className="space-y-3">
              {globalBudget > 0 && (
                <div>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="font-medium">Presupuesto global</span>
                    <span>{formatCOP(snapshot.expense)} / {formatCOP(globalBudget)}</span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${snapshot.expense > globalBudget ? "bg-rose-500" : "bg-emerald-500"}`}
                      style={{ width: `${Math.min(100, (snapshot.expense / globalBudget) * 100)}%` }}
                    />
                  </div>
                </div>
              )}
              {budgeted.map((c) => {
                const used = spentByCat.get(c.name) || 0;
                const budget = toNumber(c.budget_monthly);
                const pct = Math.min(100, (used / budget) * 100);
                return (
                  <div key={c.id}>
                    <div className="flex justify-between text-xs mb-1">
                      <span className="font-medium">{c.name}</span>
                      <span className={used > budget ? "text-rose-600 font-semibold" : "text-slate-500"}>
                        {formatCOP(used)} / {formatCOP(budget)}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${used > budget ? "bg-rose-500" : pct >= 80 ? "bg-amber-500" : "bg-emerald-500"}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="card p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-semibold text-sm">Últimos movimientos</h2>
            <Link href="/movimientos" className="text-xs text-emerald-700 hover:underline">Ver todos</Link>
          </div>
          {transactions.length === 0 ? (
            <p className="text-sm text-slate-500">Aún no hay movimientos. Escribe en Telegram: <code>café 3.500 nequi</code></p>
          ) : (
            <div className="divide-y divide-slate-100">
              {transactions.map((t) => (
                <div key={t.id} className="py-2 flex items-center justify-between gap-2 text-sm">
                  <div className="min-w-0">
                    <div className="font-medium truncate">{t.description}</div>
                    <div className="text-xs text-slate-400">
                      {formatDateHuman(t.occurred_on)} · {t.source === "telegram" ? "Telegram" : t.source === "recurring" ? "Recurrente" : "Web"}
                    </div>
                  </div>
                  <span className={`font-semibold whitespace-nowrap ${t.type === "income" ? "text-emerald-600" : t.type === "transfer" ? "text-slate-500" : "text-slate-800"}`}>
                    {t.type === "income" ? "+" : t.type === "expense" ? "−" : "⇄"} {formatCOP(t.amount)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
