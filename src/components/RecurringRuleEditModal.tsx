"use client";

import { PencilSquareIcon } from "@heroicons/react/24/outline";
import { useEffect, useState } from "react";
import { Modal, useModal } from "@/components/Modal";
import { formatCOP, formatDateHuman } from "@/lib/format";
import { formatDaysOfMonth, nextDueFor, normalizeDaysOfMonth } from "@/lib/recurrence";
import { apiFetch } from "@/lib/use-data";
import type { AccountRow, CategoryRow, Frequency, RecurringRuleRow } from "@/lib/types";

const FREQ_LABEL: Record<Frequency, string> = {
  weekly: "Semanal",
  biweekly: "Quincenal",
  monthly: "Mensual",
  yearly: "Anual",
};

interface FormState {
  name: string;
  type: "expense" | "income";
  amount: string;
  account_id: string;
  category_id: string;
  frequency: Frequency;
  days_of_month: string;
  next_due: string;
  confirm_before_posting: boolean;
}

export function RecurringRuleEditModal({
  open,
  rule,
  accounts,
  categories,
  onClose,
  onSaved,
}: {
  open: boolean;
  rule: RecurringRuleRow | null;
  accounts: AccountRow[];
  categories: CategoryRow[];
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}) {
  const modal = useModal();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [form, setForm] = useState<FormState>({
    name: "",
    type: "expense",
    amount: "",
    account_id: "",
    category_id: "",
    frequency: "monthly",
    days_of_month: "1",
    next_due: "",
    confirm_before_posting: true,
  });

  useEffect(() => {
    if (!open || !rule) return;
    const fallbackDay = Math.min(28, Math.max(1, Number(rule.next_due.slice(8, 10)) || 1));
    const days = normalizeDaysOfMonth(
      rule.days_of_month && rule.days_of_month.length
        ? rule.days_of_month
        : [rule.day_of_month ?? fallbackDay],
    );
    setError("");
    setSaving(false);
    setForm({
      name: rule.name,
      type: rule.type,
      amount: String(Number(rule.amount)),
      account_id: rule.account_id,
      category_id: rule.category_id || "",
      frequency: rule.frequency,
      days_of_month: days.join(", "),
      next_due: rule.next_due,
      confirm_before_posting: rule.confirm_before_posting,
    });
  }, [open, rule]);

  if (!rule) return null;
  const ruleId = rule.id;

  const visibleCategories = categories.filter((c) => c.kind === form.type);

  function changeType(type: "expense" | "income") {
    const nextCats = categories.filter((c) => c.kind === type);
    setForm((prev) => ({
      ...prev,
      type,
      category_id: nextCats.some((c) => c.id === prev.category_id)
        ? prev.category_id
        : nextCats.find((c) => c.name.startsWith("Otros"))?.id || nextCats[0]?.id || "",
    }));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const amount = Number(form.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setError("Ingresa un monto mayor a 0.");
      return;
    }
    if (!form.name.trim()) {
      setError("Ingresa un nombre.");
      return;
    }
    if (!form.account_id) {
      setError("Selecciona una cuenta.");
      return;
    }
    const days = form.frequency === "monthly" ? normalizeDaysOfMonth(form.days_of_month) : [];
    if (form.frequency === "monthly" && !days.length) {
      setError("Ingresa al menos un día de pago entre 1 y 28 (ej. 1, 15).");
      return;
    }
    const day = form.frequency === "monthly" ? days[0] : null;
    const nextDue = form.next_due;

    const accountName = accounts.find((a) => a.id === form.account_id)?.name || "Cuenta";
    const categoryName = categories.find((c) => c.id === form.category_id)?.name || "Sin categoría";
    const confirmed = await modal.confirm({
      title: "Confirmar cambios del recurrente",
      message: [
        `${form.name.trim()} · ${form.type === "income" ? "Ingreso" : "Gasto"}`,
        `Monto: ${formatCOP(amount)}`,
        `Cuenta: ${accountName} · Categoría: ${categoryName}`,
        `Frecuencia: ${FREQ_LABEL[form.frequency]}${days.length ? ` · ${days.length > 1 ? `días ${formatDaysOfMonth(days)}` : `día ${days[0]}`}` : ""}`,
        `Próxima fecha: ${formatDateHuman(nextDue)}`,
        form.confirm_before_posting ? "Se pedirá confirmación antes de registrar." : "Se registrará automáticamente.",
      ].join("\n"),
      confirmLabel: "Guardar cambios",
    });
    if (!confirmed) return;

    setSaving(true);
    try {
      await apiFetch("/api/recurring", "PATCH", {
        id: ruleId,
        name: form.name.trim(),
        type: form.type,
        amount,
        account_id: form.account_id,
        category_id: form.category_id || null,
        frequency: form.frequency,
        day_of_month: day,
        days_of_month: form.frequency === "monthly" ? days : [],
        next_due: nextDue,
        confirm_before_posting: form.confirm_before_posting,
      });
      await onSaved();
      onClose();
      await modal.alert({
        title: "Recurrente actualizado",
        message: `${form.name.trim()} · ${formatCOP(amount)}`,
        tone: "success",
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo actualizar el recurrente.");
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
      title="Editar recurrente"
      subtitle={`${rule.name} · ${rule.active ? "Activo" : "Pausado"}`}
      size="lg"
    >
      <form onSubmit={submit} className="space-y-3">
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-2.5">
          <div className="col-span-2 lg:col-span-1">
            <label className="label">Nombre</label>
            <input
              className="input"
              required
              maxLength={100}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </div>
          <div>
            <label className="label">Tipo</label>
            <select
              className="select"
              value={form.type}
              onChange={(e) => changeType(e.target.value as "expense" | "income")}
            >
              <option value="expense">Gasto</option>
              <option value="income">Ingreso</option>
            </select>
          </div>
          <div>
            <label className="label">Monto por pago (COP)</label>
            <input
              className="input"
              type="number"
              min="1"
              step="any"
              required
              value={form.amount}
              onChange={(e) => setForm({ ...form, amount: e.target.value })}
            />
          </div>
          <div>
            <label className="label">Cuenta</label>
            <select
              className="select"
              required
              value={form.account_id}
              onChange={(e) => setForm({ ...form, account_id: e.target.value })}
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
              value={form.category_id}
              onChange={(e) => setForm({ ...form, category_id: e.target.value })}
            >
              <option value="">Sin categoría</option>
              {visibleCategories.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Frecuencia</label>
            <select
              className="select"
              value={form.frequency}
              onChange={(e) => setForm({ ...form, frequency: e.target.value as Frequency })}
            >
              {(Object.keys(FREQ_LABEL) as Frequency[]).map((f) => (
                <option key={f} value={f}>{FREQ_LABEL[f]}</option>
              ))}
            </select>
          </div>
          {form.frequency === "monthly" && (
            <div>
              <label className="label">Días de pago (1-28, ej. 1, 15)</label>
              <input
                className="input"
                required
                value={form.days_of_month}
                onChange={(e) => {
                  const value = e.target.value;
                  const days = normalizeDaysOfMonth(value);
                  setForm({
                    ...form,
                    days_of_month: value,
                    next_due: days.length ? nextDueFor("monthly", days) : form.next_due,
                  });
                }}
                placeholder="1, 15"
              />
            </div>
          )}
          <div>
            <label className="label">Próxima fecha</label>
            <input
              className="input"
              type="date"
              required
              value={form.next_due}
              onChange={(e) => setForm({ ...form, next_due: e.target.value })}
            />
          </div>
        </div>

        <label className="flex items-center gap-2 text-xs text-ink">
          <input
            type="checkbox"
            checked={form.confirm_before_posting}
            onChange={(e) => setForm({ ...form, confirm_before_posting: e.target.checked })}
          />
          Preguntar antes de registrar en Telegram (recomendado)
        </label>

        {error && <p className="text-[11px] text-negative">{error}</p>}

        <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-3">
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>
            Cancelar
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            <PencilSquareIcon className="h-3.5 w-3.5" />
            {saving ? "Guardando…" : "Guardar cambios"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
