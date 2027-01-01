"use client";

import { ArrowsRightLeftIcon, PlusIcon } from "@heroicons/react/24/outline";
import Link from "next/link";
import { CategoryPie, DailyBars } from "@/components/Charts";
import { OnboardingChecklist } from "@/components/OnboardingChecklist";
import { formatCOP, formatDateHuman, toNumber } from "@/lib/format";
import type { LoanOverview } from "@/lib/loans/repo";
import type { OnboardingState } from "@/lib/onboarding";
import type { MonthlySnapshot } from "@/lib/repo";
import type { AccountRow, CategoryRow, TransactionRow } from "@/lib/types";

interface Props {
  userName: string;
  accounts: AccountRow[];
  categories: CategoryRow[];
  transactions: TransactionRow[];
  snapshot: MonthlySnapshot;
  globalBudget: number;
  onboarding: OnboardingState;
  loans: LoanOverview[];
}

export function DashboardClient({ userName, accounts, categories, transactions, snapshot, globalBudget, onboarding, loans }: Props) {
  const totalBalance = accounts.reduce((sum, a) => sum + toNumber(a.balance), 0);
  const budgeted = categories.filter((c) => c.kind === "expense" && toNumber(c.budget_monthly) > 0);
  const spentByCat = new Map(snapshot.byCategory.map((c) => [c.name, c.amount]));

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">Hola, {userName}</h1>
          <p className="page-subtitle">Panorama de tus finanzas en pesos colombianos</p>
        </div>
        <Link href="/movimientos" className="btn btn-primary">
          <PlusIcon className="h-3.5 w-3.5" />
          Nuevo movimiento
        </Link>
      </div>

      <OnboardingChecklist initial={onboarding} accounts={accounts} categories={categories} />

      {loans.length > 0 && (
        <div className="card p-3">
          <div className="flex items-center justify-between gap-2 mb-2">
            <h2 className="section-title">Préstamos activos</h2>
            <Link href="/prestamos" className="text-[11px] text-accent hover:underline">Ver todos</Link>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {loans.slice(0, 4).map(({ loan, paidCount, remainingCount, nextDue, totalInterestRemaining }) => {
              const total = paidCount + remainingCount;
              const pct = total > 0 ? Math.round((paidCount / total) * 100) : 0;
              return (
                <div key={loan.id} className="rounded-md border border-line bg-elevated/40 p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-ink truncate">{loan.name}</span>
                    <span className={`text-[10px] font-semibold ${loan.direction === "debt" ? "text-negative" : "text-positive"}`}>
                      {loan.direction === "debt" ? "Deuda" : "Me deben"}
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between gap-2 mt-1">
                    <span className="text-sm font-bold text-ink">{formatCOP(loan.current_balance)}</span>
                    <span className="text-[10px] text-muted">faltan {remainingCount} de {total} cuotas</span>
                  </div>
                  <div className="h-1.5 rounded-sm bg-elevated overflow-hidden mt-1.5">
                    <div className={loan.direction === "debt" ? "h-full bg-accent" : "h-full bg-positive"} style={{ width: `${pct}%` }} />
                  </div>
                  <div className="flex justify-between text-[10px] text-muted mt-1">
                    <span>{nextDue ? `Próxima: ${formatDateHuman(nextDue)}` : "Sin cuotas pendientes"}</span>
                    <span>Intereses rest.: {formatCOP(totalInterestRemaining)}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
        <div className="card p-3">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-muted">Patrimonio en cuentas</div>
          <div className="kpi-value mt-0.5">{formatCOP(totalBalance)}</div>
          <div className="text-[10px] text-faint mt-0.5">{accounts.length} cuentas activas</div>
        </div>
        <div className="card p-3">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-muted">Ingresos del mes</div>
          <div className="kpi-value mt-0.5 text-positive">{formatCOP(snapshot.income)}</div>
        </div>
        <div className="card p-3">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-muted">Gastos del mes</div>
          <div className="kpi-value mt-0.5 text-warning">{formatCOP(snapshot.expense)}</div>
        </div>
        <div className="card p-3">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-muted">Balance del mes</div>
          <div className={`kpi-value mt-0.5 ${snapshot.net >= 0 ? "text-positive" : "text-negative"}`}>
            {formatCOP(snapshot.net)}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
        <div className="card p-3">
          <h2 className="section-title mb-2">Gastos por categoría</h2>
          <CategoryPie data={snapshot.byCategory} />
          <div className="mt-2 space-y-1">
            {snapshot.byCategory.slice(0, 6).map((c) => (
              <div key={c.name} className="flex items-center justify-between text-[11px]">
                <span className="flex items-center gap-1.5 text-muted">
                  <span className="w-2 h-2 rounded-full" style={{ backgroundColor: c.color }} />
                  {c.name}
                </span>
                <span className="font-semibold text-ink">{formatCOP(c.amount)}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="card p-3">
          <h2 className="section-title mb-2">Evolución diaria del mes</h2>
          <DailyBars data={snapshot.daily} />
          <div className="flex gap-3 text-[10px] text-muted mt-1.5">
            <span><span className="inline-block w-2 h-2 rounded-sm bg-positive mr-1" />Ingresos</span>
            <span><span className="inline-block w-2 h-2 rounded-sm bg-warning mr-1" />Gastos</span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
        <div className="card p-3">
          <div className="flex items-center justify-between mb-2">
            <h2 className="section-title">Presupuestos</h2>
            <Link href="/presupuestos" className="text-[11px] text-accent hover:underline">Editar</Link>
          </div>
          {budgeted.length === 0 && globalBudget <= 0 ? (
            <p className="text-xs text-muted">Aún no defines presupuestos. Ve a Presupuestos para crearlos.</p>
          ) : (
            <div className="space-y-2">
              {globalBudget > 0 && (
                <div>
                  <div className="flex justify-between text-[11px] mb-1">
                    <span className="font-medium text-ink">Presupuesto global</span>
                    <span className="text-muted">{formatCOP(snapshot.expense)} / {formatCOP(globalBudget)}</span>
                  </div>
                  <div className="h-1.5 rounded-sm bg-elevated overflow-hidden">
                    <div
                      className={`h-full ${snapshot.expense > globalBudget ? "bg-negative" : "bg-positive"}`}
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
                    <div className="flex justify-between text-[11px] mb-1">
                      <span className="font-medium text-ink">{c.name}</span>
                      <span className={used > budget ? "text-negative font-semibold" : "text-muted"}>
                        {formatCOP(used)} / {formatCOP(budget)}
                      </span>
                    </div>
                    <div className="h-1.5 rounded-sm bg-elevated overflow-hidden">
                      <div
                        className={`h-full ${used > budget ? "bg-negative" : pct >= 80 ? "bg-warning" : "bg-positive"}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="card p-3">
          <div className="flex items-center justify-between mb-2">
            <h2 className="section-title">Últimos movimientos</h2>
            <Link href="/movimientos" className="text-[11px] text-accent hover:underline">Ver todos</Link>
          </div>
          {transactions.length === 0 ? (
            <p className="text-xs text-muted">
              Aún no hay movimientos. Escribe en Telegram: <code>café 3.500 nequi</code>
            </p>
          ) : (
            <div className="divide-y divide-line">
              {transactions.map((t) => (
                <div key={t.id} className="py-1.5 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-medium truncate text-ink">{t.description}</div>
                    <div className="text-[10px] text-faint">
                      {formatDateHuman(t.occurred_on)} · {t.source === "telegram" ? "Telegram" : t.source === "recurring" ? "Recurrente" : "Web"}
                    </div>
                  </div>
                  <span
                    className={`font-semibold whitespace-nowrap ${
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
