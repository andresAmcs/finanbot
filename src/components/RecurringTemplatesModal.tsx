"use client";

import { ArrowLeftIcon, ArrowPathIcon } from "@heroicons/react/24/outline";
import { useEffect, useState } from "react";
import { Modal, useModal } from "@/components/Modal";
import { formatCOP } from "@/lib/format";
import { normalizeDaysOfMonth } from "@/lib/recurrence";
import { findRecurringTemplate, RECURRING_TEMPLATES } from "@/lib/recurring-templates";
import { apiFetch } from "@/lib/use-data";
import type { AccountRow, CategoryRow, Frequency } from "@/lib/types";

const FREQ_LABEL: Record<Frequency, string> = {
  weekly: "Semanal",
  biweekly: "Quincenal",
  monthly: "Mensual",
  yearly: "Anual",
};

export function RecurringTemplatesModal({
  open,
  onClose,
  accounts,
  categories,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  accounts: AccountRow[];
  categories: CategoryRow[];
  onCreated: () => Promise<void> | void;
}) {
  const modal = useModal();
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [form, setForm] = useState({
    name: "",
    type: "expense" as "expense" | "income",
    amount: "",
    account_id: "",
    category_id: "",
    frequency: "monthly" as Frequency,
    days_of_month: "1",
    confirm_before_posting: true,
  });

  useEffect(() => {
    if (!open) {
      setSelectedKey(null);
      setError("");
      setSaving(false);
    }
  }, [open]);

  function pickTemplate(key: string) {
    const template = findRecurringTemplate(key);
    if (!template) return;
    const kind = template.type;
    const category =
      categories.find((c) => c.kind === kind && c.name.toLowerCase() === template.categoryName.toLowerCase()) ??
      categories.find((c) => c.kind === kind && c.name.startsWith("Otros")) ??
      categories.find((c) => c.kind === kind);
    setSelectedKey(key);
    setError("");
    setForm({
      name: template.name,
      type: template.type,
      amount: "",
      account_id: accounts[0]?.id || "",
      category_id: category?.id || "",
      frequency: template.frequency,
      days_of_month: String(template.dayOfMonth),
      confirm_before_posting: true,
    });
  }

  const selected = selectedKey ? findRecurringTemplate(selectedKey) : null;
  const visibleCategories = categories.filter((c) => c.kind === form.type);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const amount = Number(form.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setError("Ingresa un monto mayor a 0.");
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
    setSaving(true);
    try {
      await apiFetch("/api/recurring", "POST", {
        name: form.name,
        type: form.type,
        amount,
        account_id: form.account_id,
        category_id: form.category_id || null,
        frequency: form.frequency,
        day_of_month: form.frequency === "monthly" ? days[0] : null,
        days_of_month: form.frequency === "monthly" ? days : [],
        confirm_before_posting: form.confirm_before_posting,
      });
      const message = `${form.name} · ${formatCOP(amount)} · ${FREQ_LABEL[form.frequency]}`;
      await onCreated();
      onClose();
      await modal.alert({ title: "Recurrente creado", message, tone: "success" });
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo crear la regla.");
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
      title="Plantillas de recurrentes"
      subtitle="Elige una plantilla, ajusta el monto y el día de pago."
      size="lg"
    >
      {!selected ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {RECURRING_TEMPLATES.map((template) => (
            <button
              key={template.key}
              type="button"
              onClick={() => pickTemplate(template.key)}
              className="text-left rounded-md border border-line bg-elevated/50 hover:bg-elevated p-2.5 transition"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-ink">{template.name}</span>
                <span
                  className={`text-[10px] font-semibold uppercase ${
                    template.type === "income" ? "text-positive" : "text-muted"
                  }`}
                >
                  {template.type === "income" ? "Ingreso" : "Gasto"}
                </span>
              </div>
              <p className="text-[11px] text-muted mt-0.5">{template.hint}</p>
              <p className="text-[10px] text-faint mt-1">
                {FREQ_LABEL[template.frequency]} · día {template.dayOfMonth}
              </p>
            </button>
          ))}
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-3">
          <button
            type="button"
            onClick={() => {
              setSelectedKey(null);
              setError("");
            }}
            className="text-[11px] text-muted hover:text-ink inline-flex items-center gap-1"
          >
            <ArrowLeftIcon className="h-3 w-3" />
            Volver a plantillas
          </button>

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
                onChange={(e) => {
                  const type = e.target.value as "expense" | "income";
                  const nextCats = categories.filter((c) => c.kind === type);
                  setForm({
                    ...form,
                    type,
                    category_id: nextCats.some((c) => c.id === form.category_id)
                      ? form.category_id
                      : nextCats[0]?.id || "",
                  });
                }}
              >
                <option value="expense">Gasto</option>
                <option value="income">Ingreso</option>
              </select>
            </div>
            <div>
              <label className="label">Monto (COP)</label>
              <input
                className="input"
                type="number"
                min="1"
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
                  onChange={(e) => setForm({ ...form, days_of_month: e.target.value })}
                  placeholder="1, 15"
                />
              </div>
            )}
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
              <ArrowPathIcon className="h-3.5 w-3.5" />
              {saving ? "Creando…" : "Crear recurrente"}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
