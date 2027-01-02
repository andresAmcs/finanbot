"use client";

import { PlusIcon } from "@heroicons/react/24/outline";
import { useEffect, useMemo, useState } from "react";
import { Modal, useModal } from "@/components/Modal";
import { formatCOP, formatDateHuman, todayInBogota } from "@/lib/format";
import { addMonthsClamped, calculateLoan, LoanMathError, type LoanRateType, type LoanSolveMode } from "@/lib/loans/math";
import { apiFetch } from "@/lib/use-data";
import type { AccountRow, CategoryRow, LoanDirection, RecurringRuleRow } from "@/lib/types";

const MODE_LABEL: Record<LoanSolveMode, string> = {
  payment: "Calcular cuota",
  term: "Calcular plazo",
  rate: "Calcular tasa",
  principal: "Calcular capital",
};

const RATE_LABEL: Record<LoanRateType, string> = {
  EA: "Efectiva anual (EA)",
  monthly: "Mensual",
};

interface FormState {
  name: string;
  direction: LoanDirection;
  mode: LoanSolveMode;
  rateType: LoanRateType;
  principal: string;
  ratePct: string;
  termMonths: string;
  payment: string;
  firstDue: string;
  accountId: string;
  categoryId: string;
}

function parseNum(value: string): number | undefined {
  if (!value.trim()) return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

export function LoanCalculatorModal({
  open,
  mode,
  onClose,
  accounts,
  categories,
  onCreated,
  convertFromRule,
}: {
  open: boolean;
  mode: "simulate" | "create";
  onClose: () => void;
  accounts: AccountRow[];
  categories: CategoryRow[];
  onCreated: () => Promise<void> | void;
  convertFromRule?: RecurringRuleRow | null;
}) {
  const modal = useModal();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [form, setForm] = useState<FormState>({
    name: "",
    direction: "debt",
    mode: "payment",
    rateType: "EA",
    principal: "",
    ratePct: "",
    termMonths: "",
    payment: "",
    firstDue: addMonthsClamped(todayInBogota(), 1),
    accountId: "",
    categoryId: "",
  });

  useEffect(() => {
    if (!open) return;
    setError("");
    setSaving(false);
    if (mode === "simulate") {
      setForm({
        name: "",
        direction: "debt",
        mode: "payment",
        rateType: "EA",
        principal: "2000000",
        ratePct: "18",
        termMonths: "8",
        payment: "",
        firstDue: addMonthsClamped(todayInBogota(), 1),
        accountId: accounts[0]?.id || "",
        categoryId: "",
      });
    } else if (convertFromRule) {
      setForm({
        name: convertFromRule.name,
        direction: convertFromRule.type === "expense" ? "debt" : "receivable",
        mode: "principal",
        rateType: "EA",
        principal: "",
        ratePct: "",
        termMonths: "",
        payment: String(Number(convertFromRule.amount)),
        firstDue: convertFromRule.next_due || addMonthsClamped(todayInBogota(), 1),
        accountId: convertFromRule.account_id || accounts[0]?.id || "",
        categoryId: convertFromRule.category_id || "",
      });
    } else {
      setForm({
        name: "",
        direction: "debt",
        mode: "payment",
        rateType: "EA",
        principal: "",
        ratePct: "",
        termMonths: "",
        payment: "",
        firstDue: addMonthsClamped(todayInBogota(), 1),
        accountId: accounts[0]?.id || "",
        categoryId:
          categories.find((c) => c.kind === "expense" && c.name.startsWith("Otros"))?.id ||
          categories.find((c) => c.kind === "expense")?.id ||
          "",
      });
    }
  }, [open, mode, accounts, categories, convertFromRule]);

  const preview = useMemo(() => {
    try {
      const calculation = calculateLoan({
        mode: form.mode,
        principal: parseNum(form.principal),
        ratePct: parseNum(form.ratePct),
        rateType: form.rateType,
        termMonths: parseNum(form.termMonths),
        payment: parseNum(form.payment),
      });
      return { calculation, error: null as string | null };
    } catch (err) {
      return { calculation: null, error: err instanceof LoanMathError ? err.message : "Completa los datos para calcular." };
    }
  }, [form.mode, form.principal, form.ratePct, form.rateType, form.termMonths, form.payment]);

  const kind = form.direction === "debt" ? "expense" : "income";
  const visibleCategories = categories.filter((c) => c.kind === kind);
  const calc = preview.calculation;
  const scheduleStart = /^\d{4}-\d{2}-\d{2}$/.test(form.firstDue) ? form.firstDue : todayInBogota();

  function changeDirection(direction: LoanDirection) {
    const nextKind = direction === "debt" ? "expense" : "income";
    const nextCats = categories.filter((c) => c.kind === nextKind);
    setForm({
      ...form,
      direction,
      categoryId: nextCats.some((c) => c.id === form.categoryId)
        ? form.categoryId
        : nextCats.find((c) => c.name.startsWith("Otros"))?.id || nextCats[0]?.id || "",
    });
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!calc) return;
    setError("");
    if (!form.name.trim()) {
      setError("Ingresa un nombre para el préstamo.");
      return;
    }
    if (!form.accountId) {
      setError("Selecciona una cuenta.");
      return;
    }
    const confirmed = await modal.confirm({
      title: "Confirmar préstamo",
      message: [
        `${form.name.trim()} · ${form.direction === "debt" ? "Deuda (yo pago)" : "Me deben (me pagan)"}`,
        `Capital: ${formatCOP(calc.principal)}`,
        `Tasa: ${calc.ratePct}% ${calc.rateType === "EA" ? "EA" : "mensual"}`,
        `Plazo: ${calc.termMonths} cuota(s)`,
        `Cuota: ${formatCOP(calc.payment)}${Math.abs(calc.finalPayment - calc.payment) > 1 ? ` (última ${formatCOP(calc.finalPayment)})` : ""}`,
        `Total a pagar: ${formatCOP(calc.totalPaid)} · Intereses: ${formatCOP(calc.totalInterest)}`,
        `Primera cuota: ${formatDateHuman(form.firstDue)}`,
        ...(convertFromRule ? ["Se eliminará la regla recurrente para evitar duplicados."] : []),
      ].join("\n"),
      confirmLabel: "Crear préstamo",
    });
    if (!confirmed) return;

    setSaving(true);
    const recurringRuleId = convertFromRule?.id ?? null;
    try {
      await apiFetch("/api/loans", "POST", {
        name: form.name.trim(),
        direction: form.direction,
        mode: form.mode,
        principal: parseNum(form.principal),
        ratePct: parseNum(form.ratePct),
        rateType: form.rateType,
        termMonths: parseNum(form.termMonths),
        payment: parseNum(form.payment),
        firstDue: form.firstDue,
        account_id: form.accountId || null,
        category_id: form.categoryId || null,
      });
      if (recurringRuleId) {
        try {
          await apiFetch(`/api/recurring?id=${recurringRuleId}`, "DELETE");
        } catch (delErr) {
          console.warn("[loans] No se pudo eliminar la regla recurrente convertida:", delErr);
        }
      }
      await onCreated();
      onClose();
      await modal.alert({
        title: "Préstamo creado",
        message: `${form.name.trim()} · ${formatCOP(calc.principal)} a ${calc.termMonths} cuota(s).${recurringRuleId ? " Se eliminó la regla recurrente para evitar duplicados." : ""}`,
        tone: "success",
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo crear el préstamo.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!saving) onClose();
      }}
      title={mode === "simulate" ? "Simulador de préstamo" : convertFromRule ? "Convertir recurrente en préstamo" : "Nuevo préstamo"}
      subtitle={
        mode === "simulate"
          ? "Deja vacío o elige qué dato quieres calcular: cuota, plazo, tasa o capital."
          : convertFromRule
            ? `Convierte "${convertFromRule.name}" en préstamo; al crearlo se eliminará la regla recurrente.`
            : "Define el préstamo y revisa la tabla de amortización antes de crearlo."
      }
      size="xl"
    >
      <form onSubmit={submit} className="space-y-3">
        {convertFromRule && (
          <div className="rounded-md border border-line bg-warning-soft p-2 text-[11px] text-warning">
            Estás convirtiendo la regla recurrente <b>{convertFromRule.name}</b> ({formatCOP(convertFromRule.amount)}) en un
            préstamo. Al crearlo se eliminará la regla recurrente para evitar que el pago se registre dos veces.
          </div>
        )}
        {mode === "create" && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
            <div className="col-span-2">
              <label className="label">Nombre</label>
              <input
                className="input"
                required
                maxLength={120}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Ej. Préstamo Bancolombia"
              />
            </div>
            <div>
              <label className="label">Dirección</label>
              <select
                className="select"
                value={form.direction}
                onChange={(e) => changeDirection(e.target.value as LoanDirection)}
              >
                <option value="debt">Deuda (yo pago)</option>
                <option value="receivable">Me deben (me pagan)</option>
              </select>
            </div>
            <div>
              <label className="label">Primera cuota</label>
              <input
                className="input"
                type="date"
                required
                value={form.firstDue}
                onChange={(e) => setForm({ ...form, firstDue: e.target.value })}
              />
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
          <div>
            <label className="label">¿Qué quieres calcular?</label>
            <select
              className="select"
              value={form.mode}
              onChange={(e) => setForm({ ...form, mode: e.target.value as LoanSolveMode })}
            >
              {(Object.keys(MODE_LABEL) as LoanSolveMode[]).map((m) => (
                <option key={m} value={m}>{MODE_LABEL[m]}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Tipo de tasa</label>
            <select
              className="select"
              value={form.rateType}
              onChange={(e) => setForm({ ...form, rateType: e.target.value as LoanRateType })}
            >
              {(Object.keys(RATE_LABEL) as LoanRateType[]).map((t) => (
                <option key={t} value={t}>{RATE_LABEL[t]}</option>
              ))}
            </select>
          </div>
          {form.mode !== "principal" && (
            <div>
              <label className="label">Capital (COP)</label>
              <input
                className="input"
                type="number"
                min="1"
                step="any"
                value={form.principal}
                onChange={(e) => setForm({ ...form, principal: e.target.value })}
                placeholder="2000000"
              />
            </div>
          )}
          {form.mode !== "rate" && (
            <div>
              <label className="label">Tasa (%)</label>
              <input
                className="input"
                type="number"
                min="0"
                step="any"
                value={form.ratePct}
                onChange={(e) => setForm({ ...form, ratePct: e.target.value })}
                placeholder="18"
              />
            </div>
          )}
          {form.mode !== "term" && (
            <div>
              <label className="label">Plazo (meses)</label>
              <input
                className="input"
                type="number"
                min="1"
                max="600"
                step="1"
                value={form.termMonths}
                onChange={(e) => setForm({ ...form, termMonths: e.target.value })}
                placeholder="8"
              />
            </div>
          )}
          {form.mode !== "payment" && (
            <div>
              <label className="label">Cuota mensual (COP)</label>
              <input
                className="input"
                type="number"
                min="1"
                step="any"
                value={form.payment}
                onChange={(e) => setForm({ ...form, payment: e.target.value })}
                placeholder="250000"
              />
            </div>
          )}
        </div>

        {mode === "create" && (
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="label">{form.direction === "debt" ? "Cuenta de pago" : "Cuenta de cobro"}</label>
              <select
                className="select"
                required
                value={form.accountId}
                onChange={(e) => setForm({ ...form, accountId: e.target.value })}
              >
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">Categoría</label>
              <select
                className="select"
                value={form.categoryId}
                onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
              >
                <option value="">Sin categoría</option>
                {visibleCategories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
          </div>
        )}

        {calc ? (
          <div className="rounded-md border border-line bg-elevated/50 p-3 space-y-2.5">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
              <div>
                <div className="text-[10px] uppercase text-muted">Capital</div>
                <div className="text-sm font-bold text-ink">{formatCOP(calc.principal)}</div>
              </div>
              <div>
                <div className="text-[10px] uppercase text-muted">Cuota</div>
                <div className="text-sm font-bold text-ink">{formatCOP(calc.payment)}</div>
                {Math.abs(calc.finalPayment - calc.payment) > 1 && (
                  <div className="text-[10px] text-muted">Última: {formatCOP(calc.finalPayment)}</div>
                )}
              </div>
              <div>
                <div className="text-[10px] uppercase text-muted">Plazo</div>
                <div className="text-sm font-bold text-ink">{calc.termMonths} mes(es)</div>
              </div>
              <div>
                <div className="text-[10px] uppercase text-muted">Tasa</div>
                <div className="text-sm font-bold text-ink">
                  {calc.ratePct.toFixed(4).replace(/\.?0+$/, "")}% {calc.rateType === "EA" ? "EA" : "mensual"}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase text-muted">Intereses</div>
                <div className="text-sm font-bold text-negative">{formatCOP(calc.totalInterest)}</div>
              </div>
              <div>
                <div className="text-[10px] uppercase text-muted">Total a pagar</div>
                <div className="text-sm font-bold text-ink">{formatCOP(calc.totalPaid)}</div>
              </div>
            </div>

            <div className="overflow-auto max-h-48 rounded border border-line bg-surface">
              <table className="w-full text-[11px]">
                <thead className="table-head sticky top-0">
                  <tr>
                    <th className="text-left font-semibold px-2 py-1.5">#</th>
                    <th className="text-left font-semibold px-2 py-1.5">Fecha estimada</th>
                    <th className="text-right font-semibold px-2 py-1.5">Cuota</th>
                    <th className="text-right font-semibold px-2 py-1.5">Interés</th>
                    <th className="text-right font-semibold px-2 py-1.5">Capital</th>
                    <th className="text-right font-semibold px-2 py-1.5">Saldo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {calc.schedule.map((row) => (
                    <tr key={row.number}>
                      <td className="px-2 py-1 text-muted">{row.number}</td>
                      <td className="px-2 py-1 text-muted">{formatDateHuman(addMonthsClamped(scheduleStart, row.number - 1))}</td>
                      <td className="px-2 py-1 text-right text-ink">{formatCOP(row.payment)}</td>
                      <td className="px-2 py-1 text-right text-negative">{formatCOP(row.interest)}</td>
                      <td className="px-2 py-1 text-right text-muted">{formatCOP(row.principal)}</td>
                      <td className="px-2 py-1 text-right text-muted">{formatCOP(row.endingBalance)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <p className="text-[11px] text-muted">{preview.error || "Completa los datos para ver el cálculo."}</p>
        )}

        {error && <p className="text-[11px] text-negative">{error}</p>}

        <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-3">
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>
            Cerrar
          </button>
          {mode === "create" && (
            <button type="submit" className="btn btn-primary" disabled={saving || !calc}>
              <PlusIcon className="h-3.5 w-3.5" />
              {saving ? "Creando…" : "Crear préstamo"}
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}
