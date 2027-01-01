"use client";

import { CalculatorIcon, PlusIcon, WalletIcon } from "@heroicons/react/24/outline";
import { useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { LoanCalculatorModal } from "@/components/LoanCalculatorModal";
import { LoanDetailModal } from "@/components/LoanDetailModal";
import { formatCOP, formatDateHuman, toNumber } from "@/lib/format";
import { apiFetch, useData } from "@/lib/use-data";
import type { LoanRow } from "@/lib/types";

interface LoanOverview {
  loan: LoanRow;
  paidCount: number;
  remainingCount: number;
  nextDue: string | null;
  totalInterestRemaining: number;
}

interface LoansResponse {
  loans: LoanOverview[];
  totals: { debtBalance: number; receivableBalance: number };
}

export default function PrestamosPage() {
  const { data, loading, error, refresh } = useData();
  const [loans, setLoans] = useState<LoanOverview[]>([]);
  const [totals, setTotals] = useState({ debtBalance: 0, receivableBalance: 0 });
  const [loadingLoans, setLoadingLoans] = useState(true);
  const [loansError, setLoansError] = useState("");
  const [calculatorMode, setCalculatorMode] = useState<"simulate" | "create" | null>(null);
  const [detailLoanId, setDetailLoanId] = useState<string | null>(null);

  async function loadLoans() {
    try {
      const res = await apiFetch<LoansResponse>("/api/loans", "GET");
      setLoans(res.loans);
      setTotals(res.totals);
      setLoansError("");
    } catch (err) {
      setLoansError(err instanceof Error ? err.message : "No se pudieron cargar los préstamos.");
    } finally {
      setLoadingLoans(false);
    }
  }

  useEffect(() => {
    void loadLoans();
  }, []);

  async function refreshAll() {
    await Promise.all([loadLoans(), refresh()]);
  }

  if (loading && !data) return <AppShell><p className="text-xs text-muted">Cargando…</p></AppShell>;
  if (error && !data) return <AppShell><p className="text-xs text-negative">{error}</p></AppShell>;
  if (!data) return null;

  const { accounts, categories } = data;

  return (
    <AppShell userName={data.user.first_name}>
      <div className="page">
        <div className="page-header">
          <div>
            <h1 className="page-title">Préstamos</h1>
            <p className="page-subtitle">
              Controla deudas y préstamos que hiciste, con cuotas, intereses y abonos extra.
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button type="button" onClick={() => setCalculatorMode("simulate")} className="btn btn-ghost">
              <CalculatorIcon className="h-3.5 w-3.5" />
              Simular
            </button>
            <button type="button" onClick={() => setCalculatorMode("create")} className="btn btn-primary">
              <PlusIcon className="h-3.5 w-3.5" />
              Nuevo préstamo
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div className="card p-3">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-muted">Deuda pendiente</div>
            <div className="kpi-value mt-0.5 text-negative">{formatCOP(totals.debtBalance)}</div>
            <div className="text-[10px] text-faint mt-0.5">Préstamos que yo pago</div>
          </div>
          <div className="card p-3">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-muted">Me deben</div>
            <div className="kpi-value mt-0.5 text-positive">{formatCOP(totals.receivableBalance)}</div>
            <div className="text-[10px] text-faint mt-0.5">Préstamos que hice</div>
          </div>
          <div className="card p-3">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-muted">Balance neto</div>
            <div
              className={`kpi-value mt-0.5 ${
                totals.receivableBalance - totals.debtBalance >= 0 ? "text-positive" : "text-negative"
              }`}
            >
              {formatCOP(totals.receivableBalance - totals.debtBalance)}
            </div>
            <div className="text-[10px] text-faint mt-0.5">Me deben − deuda</div>
          </div>
        </div>

        {loansError && <p className="text-xs text-negative">{loansError}</p>}

        {loadingLoans ? (
          <p className="text-xs text-muted">Cargando préstamos…</p>
        ) : loans.length === 0 ? (
          <div className="card p-5 text-center space-y-2">
            <WalletIcon className="h-7 w-7 text-faint mx-auto" />
            <h2 className="section-title">Sin préstamos activos</h2>
            <p className="text-[11px] text-muted max-w-md mx-auto">
              Puedes simular un préstamo antes de pedirlo o registrarlo para llevar el control de cuotas, intereses y
              saldo pendiente.
            </p>
            <div className="flex flex-wrap justify-center gap-2 pt-1">
              <button type="button" onClick={() => setCalculatorMode("simulate")} className="btn btn-ghost btn-xs">
                <CalculatorIcon className="h-3 w-3" />
                Simular
              </button>
              <button type="button" onClick={() => setCalculatorMode("create")} className="btn btn-primary btn-xs">
                <PlusIcon className="h-3 w-3" />
                Crear préstamo
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
            {loans.map((item) => {
              const loan = item.loan;
              const totalInstallments = item.paidCount + item.remainingCount;
              const progress = totalInstallments > 0 ? Math.round((item.paidCount / totalInstallments) * 100) : 0;
              const isDebt = loan.direction === "debt";
              return (
                <div key={loan.id} className="card p-3 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <h2 className="text-sm font-semibold text-ink truncate">{loan.name}</h2>
                        <span
                          className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                            isDebt ? "bg-negative-soft text-negative" : "bg-positive-soft text-positive"
                          }`}
                        >
                          {isDebt ? "Deuda" : "Me deben"}
                        </span>
                      </div>
                      <p className="text-[11px] text-muted mt-0.5">
                        {Number(loan.rate_pct).toFixed(4).replace(/\.?0+$/, "")}%{" "}
                        {loan.rate_type === "EA" ? "EA" : "mensual"} · cuota {formatCOP(loan.payment_amount)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setDetailLoanId(loan.id)}
                      className="btn btn-ghost btn-xs"
                    >
                      Ver detalle
                    </button>
                  </div>

                  <div className="flex items-end justify-between gap-2">
                    <div>
                      <div className="text-[10px] text-muted uppercase">Saldo pendiente</div>
                      <div className={`text-lg font-bold ${isDebt ? "text-ink" : "text-ink"}`}>
                        {formatCOP(loan.current_balance)}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-[10px] text-muted uppercase">Cuotas restantes</div>
                      <div className="text-xs font-semibold text-ink">{item.remainingCount} de {totalInstallments}</div>
                    </div>
                  </div>

                  <div className="h-1.5 rounded-sm bg-elevated overflow-hidden">
                    <div
                      className={isDebt ? "h-full bg-accent" : "h-full bg-positive"}
                      style={{ width: `${progress}%` }}
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
                    <span>
                      Próxima cuota:{" "}
                      <b className="text-ink">
                        {item.nextDue ? formatDateHuman(item.nextDue) : "—"}
                      </b>
                    </span>
                    <span>
                      Intereses restantes: <b className="text-ink">{formatCOP(item.totalInterestRemaining)}</b>
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <LoanCalculatorModal
        open={calculatorMode !== null}
        mode={calculatorMode || "simulate"}
        onClose={() => setCalculatorMode(null)}
        accounts={accounts}
        categories={categories}
        onCreated={refreshAll}
      />
      <LoanDetailModal
        open={detailLoanId !== null}
        loanId={detailLoanId}
        onClose={() => setDetailLoanId(null)}
        onChanged={refreshAll}
      />
    </AppShell>
  );
}
