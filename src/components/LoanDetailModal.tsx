"use client";

import { CheckIcon, PlusIcon } from "@heroicons/react/24/outline";
import { useEffect, useMemo, useState } from "react";
import { Modal, useModal } from "@/components/Modal";
import { formatCOP, formatDateHuman, toNumber } from "@/lib/format";
import { recalculateAfterExtra, round2, type ExtraStrategy } from "@/lib/loans/math";
import { apiFetch } from "@/lib/use-data";
import type { LoanInstallmentRow, LoanRow } from "@/lib/types";

interface DetailState {
  loan: LoanRow;
  installments: LoanInstallmentRow[];
}

export function LoanDetailModal({
  open,
  loanId,
  onClose,
  onChanged,
}: {
  open: boolean;
  loanId: string | null;
  onClose: () => void;
  onChanged: () => Promise<void> | void;
}) {
  const modal = useModal();
  const [detail, setDetail] = useState<DetailState | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [extraOpen, setExtraOpen] = useState(false);
  const [extraAmount, setExtraAmount] = useState("");
  const [strategy, setStrategy] = useState<ExtraStrategy>("term");
  const [extraError, setExtraError] = useState("");

  async function load(id: string) {
    setLoading(true);
    setError("");
    try {
      const res = await apiFetch<{ loan: LoanRow; installments: LoanInstallmentRow[] }>(
        `/api/loans/${id}`,
        "GET",
      );
      setDetail({ loan: res.loan, installments: res.installments });
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo cargar el préstamo.");
      setDetail(null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!open || !loanId) {
      setDetail(null);
      setError("");
      setExtraOpen(false);
      setExtraAmount("");
      setExtraError("");
      return;
    }
    setExtraOpen(false);
    setExtraAmount("");
    setExtraError("");
    void load(loanId);
  }, [open, loanId]);

  const pending = useMemo(
    () => (detail ? detail.installments.filter((i) => i.status === "pending").sort((a, b) => a.number - b.number) : []),
    [detail],
  );
  const paidCount = detail ? detail.installments.filter((i) => i.status === "paid").length : 0;
  const nextPending = pending[0] ?? null;

  const extraPreview = useMemo(() => {
    if (!detail || !extraOpen) return null;
    const amount = Number(extraAmount);
    if (!Number.isFinite(amount) || amount <= 0) return { error: "Ingresa un monto mayor a 0." };
    const balance = round2(toNumber(detail.loan.current_balance));
    const applied = Math.min(round2(amount), balance);
    const newBalance = round2(Math.max(0, balance - applied));
    if (newBalance <= 0.01) {
      return {
        applied,
        payoff: true,
        newPayment: 0,
        newTermMonths: 0,
        remainingAfter: 0,
        interestRemaining: 0,
        error: null as string | null,
      };
    }
    if (!pending.length) return { error: "No hay cuotas pendientes." };
    try {
      const recalc = recalculateAfterExtra({
        balance: newBalance,
        monthlyRate: toNumber(detail.loan.monthly_rate),
        remainingPeriods: pending.length,
        currentPayment: toNumber(detail.loan.payment_amount),
        strategy,
      });
      return {
        applied,
        payoff: false,
        newPayment: recalc.payment,
        newTermMonths: recalc.termMonths,
        remainingAfter: recalc.termMonths,
        interestRemaining: recalc.totalInterestRemaining,
        error: null as string | null,
      };
    } catch (err) {
      return { error: err instanceof Error ? err.message : "No se pudo calcular el abono." };
    }
  }, [detail, extraOpen, extraAmount, strategy, pending.length]);

  async function payNext() {
    if (!detail || !nextPending) return;
    const confirmed = await modal.confirm({
      title: `Registrar pago de cuota ${nextPending.number}`,
      message: [
        `${detail.loan.name}`,
        `Cuota: ${formatCOP(nextPending.payment)}`,
        `Interés: ${formatCOP(nextPending.interest)} · Capital: ${formatCOP(nextPending.principal)}`,
        `Vencimiento: ${formatDateHuman(nextPending.due_date)}`,
        detail.loan.direction === "debt" ? "Se registrará como gasto." : "Se registrará como ingreso.",
      ].join("\n"),
      confirmLabel: "Registrar pago",
    });
    if (!confirmed) return;
    setBusy(true);
    setError("");
    try {
      await apiFetch(`/api/loans/${detail.loan.id}/payments`, "POST", { installment_id: nextPending.id });
      await load(detail.loan.id);
      await onChanged();
      await modal.alert({
        title: "Pago registrado",
        message: `Cuota ${nextPending.number} de ${detail.loan.name} · ${formatCOP(nextPending.payment)}.`,
        tone: "success",
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo registrar el pago.");
    } finally {
      setBusy(false);
    }
  }

  async function submitExtra(e: React.FormEvent) {
    e.preventDefault();
    if (!detail || !extraPreview || extraPreview.error) return;
    const confirmed = await modal.confirm({
      title: "Confirmar abono extra",
      message: [
        `${detail.loan.name}`,
        `Abono: ${formatCOP(extraPreview.applied)}`,
        extraPreview.payoff
          ? "Con este abono el préstamo queda pagado en su totalidad."
          : strategy === "term"
            ? `Nueva cuota: ${formatCOP(extraPreview.newPayment)} · nuevas cuotas restantes: ${extraPreview.newTermMonths}`
            : `Nueva cuota: ${formatCOP(extraPreview.newPayment)} · se mantienen ${extraPreview.newTermMonths} cuotas`,
        detail.loan.direction === "debt"
          ? "Se registrará como gasto."
          : "Se registrará como ingreso.",
      ].join("\n"),
      confirmLabel: "Aplicar abono",
    });
    if (!confirmed) return;

    setBusy(true);
    setExtraError("");
    try {
      const amount = Number(extraAmount);
      await apiFetch(`/api/loans/${detail.loan.id}/extra`, "POST", { amount, strategy });
      setExtraOpen(false);
      setExtraAmount("");
      await load(detail.loan.id);
      await onChanged();
      await modal.alert({
        title: "Abono aplicado",
        message: extraPreview.payoff
          ? "El préstamo quedó pagado."
          : `Nueva cuota: ${formatCOP(extraPreview.newPayment)} · ${extraPreview.newTermMonths} cuota(s) restantes.`,
        tone: "success",
      });
    } catch (err) {
      setExtraError(err instanceof Error ? err.message : "No se pudo aplicar el abono.");
    } finally {
      setBusy(false);
    }
  }

  const loan = detail?.loan;
  const rateTypeLabel = loan?.rate_type === "EA" ? "EA" : "mensual";

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!busy) onClose();
      }}
      title={loan ? loan.name : "Detalle del préstamo"}
      subtitle={
        loan
          ? `${loan.direction === "debt" ? "Deuda (yo pago)" : "Me deben (me pagan)"} · ${loan.status === "paid" ? "Pagado" : "Activo"}`
          : undefined
      }
      size="xl"
    >
      {loading && !detail ? (
        <p className="text-xs text-muted">Cargando…</p>
      ) : !detail || !loan ? (
        <p className="text-xs text-negative">{error || "No se pudo cargar el préstamo."}</p>
      ) : (
        <div className="space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
            <div className="rounded-md border border-line bg-elevated/40 p-2">
              <div className="text-[10px] uppercase text-muted">Saldo pendiente</div>
              <div className="text-sm font-bold text-ink">{formatCOP(loan.current_balance)}</div>
            </div>
            <div className="rounded-md border border-line bg-elevated/40 p-2">
              <div className="text-[10px] uppercase text-muted">Cuota</div>
              <div className="text-sm font-bold text-ink">{formatCOP(loan.payment_amount)}</div>
            </div>
            <div className="rounded-md border border-line bg-elevated/40 p-2">
              <div className="text-[10px] uppercase text-muted">Tasa</div>
              <div className="text-sm font-bold text-ink">
                {Number(loan.rate_pct).toFixed(4).replace(/\.?0+$/, "")}% {rateTypeLabel}
              </div>
            </div>
            <div className="rounded-md border border-line bg-elevated/40 p-2">
              <div className="text-[10px] uppercase text-muted">Cuotas</div>
              <div className="text-sm font-bold text-ink">
                {paidCount}/{loan.term_months} pagadas
              </div>
            </div>
            <div className="rounded-md border border-line bg-elevated/40 p-2">
              <div className="text-[10px] uppercase text-muted">Próxima cuota</div>
              <div className="text-sm font-bold text-ink">
                {nextPending ? formatDateHuman(nextPending.due_date) : "—"}
              </div>
            </div>
            <div className="rounded-md border border-line bg-elevated/40 p-2">
              <div className="text-[10px] uppercase text-muted">Intereses restantes</div>
              <div className="text-sm font-bold text-negative">
                {formatCOP(pending.reduce((sum, i) => sum + toNumber(i.interest), 0))}
              </div>
            </div>
          </div>

          {loan.status === "active" && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void payNext()}
                disabled={busy || !nextPending}
                className="btn btn-primary btn-xs"
              >
                <CheckIcon className="h-3 w-3" />
                {nextPending ? `Registrar pago cuota ${nextPending.number}` : "Sin cuotas pendientes"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setExtraOpen((v) => !v);
                  setExtraError("");
                }}
                disabled={busy}
                className="btn btn-ghost btn-xs"
              >
                <PlusIcon className="h-3 w-3" />
                Abonar extra a capital
              </button>
              {error && <span className="text-[11px] text-negative">{error}</span>}
            </div>
          )}

          {extraOpen && loan.status === "active" && (
            <form onSubmit={submitExtra} className="rounded-md border border-line bg-elevated/40 p-3 space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="label">Monto del abono (COP)</label>
                  <input
                    className="input"
                    type="number"
                    min="1"
                    step="any"
                    required
                    value={extraAmount}
                    onChange={(e) => setExtraAmount(e.target.value)}
                    placeholder="Ej. 400000"
                  />
                </div>
                <div>
                  <label className="label">Después del abono</label>
                  <select
                    className="select"
                    value={strategy}
                    onChange={(e) => setStrategy(e.target.value as ExtraStrategy)}
                  >
                    <option value="term">Reducir plazo manteniendo cuota</option>
                    <option value="payment">Reducir cuota manteniendo plazo</option>
                  </select>
                </div>
              </div>
              {extraPreview && (
                <div className="text-[11px]">
                  {extraPreview.error ? (
                    <span className="text-negative">{extraPreview.error}</span>
                  ) : extraPreview.payoff ? (
                    <span className="text-positive">Con este abono se paga el saldo total del préstamo.</span>
                  ) : (
                    <span className="text-muted">
                      Abono aplicado: <b className="text-ink">{formatCOP(extraPreview.applied)}</b> · Nueva cuota:{" "}
                      <b className="text-ink">{formatCOP(extraPreview.newPayment)}</b> · Cuotas restantes:{" "}
                      <b className="text-ink">{extraPreview.newTermMonths}</b> · Intereses restantes:{" "}
                      <b className="text-ink">{formatCOP(extraPreview.interestRemaining)}</b>
                    </span>
                  )}
                </div>
              )}
              {extraError && <p className="text-[11px] text-negative">{extraError}</p>}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  className="btn btn-ghost btn-xs"
                  onClick={() => {
                    setExtraOpen(false);
                    setExtraAmount("");
                    setExtraError("");
                  }}
                  disabled={busy}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="btn btn-primary btn-xs"
                  disabled={busy || !extraPreview || Boolean(extraPreview.error)}
                >
                  {busy ? "Aplicando…" : "Aplicar abono"}
                </button>
              </div>
            </form>
          )}

          <div className="overflow-auto max-h-64 rounded-md border border-line">
            <table className="w-full text-[11px]">
              <thead className="table-head sticky top-0">
                <tr>
                  <th className="text-left font-semibold px-2 py-1.5">#</th>
                  <th className="text-left font-semibold px-2 py-1.5">Vence</th>
                  <th className="text-right font-semibold px-2 py-1.5">Cuota</th>
                  <th className="text-right font-semibold px-2 py-1.5">Interés</th>
                  <th className="text-right font-semibold px-2 py-1.5">Capital</th>
                  <th className="text-right font-semibold px-2 py-1.5">Saldo</th>
                  <th className="text-left font-semibold px-2 py-1.5">Estado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {detail.installments.map((row) => (
                  <tr key={row.id} className={row.status === "paid" ? "bg-positive-soft/40" : ""}>
                    <td className="px-2 py-1.5 text-muted">{row.number}</td>
                    <td className="px-2 py-1.5 text-muted whitespace-nowrap">{formatDateHuman(row.due_date)}</td>
                    <td className="px-2 py-1.5 text-right font-medium text-ink">{formatCOP(row.payment)}</td>
                    <td className="px-2 py-1.5 text-right text-negative">{formatCOP(row.interest)}</td>
                    <td className="px-2 py-1.5 text-right text-muted">{formatCOP(row.principal)}</td>
                    <td className="px-2 py-1.5 text-right text-muted">{formatCOP(row.ending_balance)}</td>
                    <td className="px-2 py-1.5">
                      {row.status === "paid" ? (
                        <span className="text-positive font-semibold">Pagada</span>
                      ) : (
                        <span className="text-muted">Pendiente</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Modal>
  );
}
