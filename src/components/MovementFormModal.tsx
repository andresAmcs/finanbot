"use client";

import { useEffect, useState } from "react";
import { Modal, useModal } from "@/components/Modal";
import { formatCOP, formatDateHuman, todayInBogota } from "@/lib/format";
import { apiFetch } from "@/lib/use-data";
import type { AccountRow, CategoryRow, TransactionRow, TransactionType } from "@/lib/types";

interface FormState {
  type: TransactionType;
  amount: string;
  description: string;
  occurred_on: string;
  account_id: string;
  to_account_id: string;
  category_id: string;
}

const TYPE_LABEL: Record<TransactionType, string> = {
  expense: "Gasto",
  income: "Ingreso",
  transfer: "Transferencia",
};

export function MovementFormModal({
  open,
  mode,
  transaction,
  accounts,
  categories,
  onClose,
  onSaved,
}: {
  open: boolean;
  mode: "create" | "edit";
  transaction?: TransactionRow | null;
  accounts: AccountRow[];
  categories: CategoryRow[];
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}) {
  const modal = useModal();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [form, setForm] = useState<FormState>({
    type: "expense",
    amount: "",
    description: "",
    occurred_on: todayInBogota(),
    account_id: "",
    to_account_id: "",
    category_id: "",
  });

  useEffect(() => {
    if (!open) return;
    setError("");
    setSaving(false);
    if (mode === "edit" && transaction) {
      const otherAccount = accounts.find((a) => a.id !== transaction.account_id)?.id || "";
      setForm({
        type: transaction.type,
        amount: String(Number(transaction.amount)),
        description: transaction.description,
        occurred_on: transaction.occurred_on,
        account_id: transaction.account_id,
        to_account_id: transaction.to_account_id || otherAccount,
        category_id: transaction.category_id || "",
      });
    } else {
      const firstAccount = accounts[0]?.id || "";
      const firstOther = accounts.find((a) => a.id !== firstAccount)?.id || "";
      setForm({
        type: "expense",
        amount: "",
        description: "",
        occurred_on: todayInBogota(),
        account_id: firstAccount,
        to_account_id: firstOther,
        category_id: categories.find((c) => c.kind === "expense")?.id || "",
      });
    }
  }, [open, mode, transaction, accounts, categories]);

  const visibleCategories = categories.filter((c) => c.kind === (form.type === "income" ? "income" : "expense"));

  function changeType(next: TransactionType) {
    const nextCats = categories.filter((c) => c.kind === (next === "income" ? "income" : "expense"));
    setForm((prev) => ({
      ...prev,
      type: next,
      category_id: next === "transfer" ? "" : nextCats.some((c) => c.id === prev.category_id) ? prev.category_id : nextCats[0]?.id || "",
    }));
  }

  function changeAccount(accountId: string) {
    setForm((prev) => ({
      ...prev,
      account_id: accountId,
      to_account_id:
        prev.type === "transfer" && prev.to_account_id === accountId
          ? accounts.find((a) => a.id !== accountId)?.id || ""
          : prev.to_account_id,
    }));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const amount = Number(form.amount);
    const description = form.description.trim();
    if (!Number.isFinite(amount) || amount <= 0) {
      setError("Ingresa un monto mayor a 0.");
      return;
    }
    if (!description) {
      setError("Ingresa una descripción.");
      return;
    }
    if (!form.account_id) {
      setError("Selecciona una cuenta.");
      return;
    }
    if (form.type === "transfer" && (!form.to_account_id || form.to_account_id === form.account_id)) {
      setError("La transferencia requiere una cuenta destino distinta.");
      return;
    }

    const accountName = accounts.find((a) => a.id === form.account_id)?.name || "Cuenta";
    const toAccountName = accounts.find((a) => a.id === form.to_account_id)?.name || "";
    const categoryName =
      form.type === "transfer"
        ? "Entre cuentas"
        : categories.find((c) => c.id === form.category_id)?.name || "Sin categoría";
    const summary = [
      `${TYPE_LABEL[form.type]}: ${description}`,
      `Monto: ${formatCOP(amount)}`,
      `Fecha: ${formatDateHuman(form.occurred_on)}`,
      `Cuenta: ${accountName}${form.type === "transfer" ? ` → ${toAccountName}` : ""}`,
      `Categoría: ${categoryName}`,
    ].join("\n");

    const confirmed = await modal.confirm({
      title: mode === "edit" ? "Confirmar cambios del movimiento" : "Confirmar nuevo movimiento",
      message: summary,
      confirmLabel: mode === "edit" ? "Guardar cambios" : "Registrar movimiento",
    });
    if (!confirmed) return;

    const payload = {
      type: form.type,
      amount,
      description,
      occurred_on: form.occurred_on,
      account_id: form.account_id,
      to_account_id: form.type === "transfer" ? form.to_account_id : null,
      category_id: form.type === "transfer" ? null : form.category_id || null,
    };

    setSaving(true);
    try {
      if (mode === "edit" && transaction) {
        await apiFetch("/api/transactions", "PATCH", { id: transaction.id, ...payload });
      } else {
        await apiFetch("/api/transactions", "POST", payload);
      }
      await onSaved();
      onClose();
      await modal.alert({
        title: mode === "edit" ? "Movimiento actualizado" : "Movimiento registrado",
        message: `${description} · ${formatCOP(amount)}`,
        tone: "success",
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "No pude guardar el movimiento.");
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
      title={mode === "edit" ? "Editar movimiento" : "Nuevo movimiento"}
      size="lg"
    >
      <form onSubmit={submit} className="space-y-3">
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
          <div>
            <label className="label">Tipo</label>
            <select className="select" value={form.type} onChange={(e) => changeType(e.target.value as TransactionType)}>
              <option value="expense">Gasto</option>
              <option value="income">Ingreso</option>
              <option value="transfer">Transferencia</option>
            </select>
          </div>
          <div>
            <label className="label">Monto (COP)</label>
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
            <label className="label">Fecha</label>
            <input
              className="input"
              type="date"
              required
              value={form.occurred_on}
              onChange={(e) => setForm({ ...form, occurred_on: e.target.value })}
            />
          </div>
          <div className="col-span-2 lg:col-span-3">
            <label className="label">Descripción</label>
            <input
              className="input"
              required
              maxLength={200}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              placeholder="Ej. Café"
            />
          </div>
          <div>
            <label className="label">Cuenta {form.type === "transfer" ? "origen" : ""}</label>
            <select className="select" required value={form.account_id} onChange={(e) => changeAccount(e.target.value)}>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </div>
          {form.type === "transfer" ? (
            <div>
              <label className="label">Cuenta destino</label>
              <select
                className="select"
                required
                value={form.to_account_id}
                onChange={(e) => setForm({ ...form, to_account_id: e.target.value })}
              >
                {accounts
                  .filter((a) => a.id !== form.account_id)
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
              </select>
            </div>
          ) : (
            <div>
              <label className="label">Categoría</label>
              <select
                className="select"
                value={form.category_id}
                onChange={(e) => setForm({ ...form, category_id: e.target.value })}
              >
                <option value="">Sin categoría</option>
                {visibleCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {error && <p className="text-[11px] text-negative">{error}</p>}

        <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-3">
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>
            Cancelar
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? "Guardando…" : mode === "edit" ? "Guardar cambios" : "Registrar movimiento"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
