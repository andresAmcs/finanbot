"use client";

import {
  ArrowPathIcon,
  CheckIcon,
  ExclamationTriangleIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import { useEffect, useState } from "react";
import { Modal, useModal } from "@/components/Modal";
import { formatCOP, formatDateHuman } from "@/lib/format";
import type { RecurringImportItem } from "@/lib/imports/extract";
import { formatDaysOfMonth, normalizeDaysOfMonth } from "@/lib/recurrence";
import { apiFetch } from "@/lib/use-data";
import type { ImportItem, ImportSource, ImportSummary } from "@/lib/types";

interface RecurringImportSummary {
  count: number;
  monthlyTotal: number;
  warnings: number;
}

type PreviewBatch =
  | {
      id: string;
      kind: "one-off";
      source: ImportSource;
      filename: string | null;
      items: ImportItem[];
      summary: ImportSummary;
    }
  | {
      id: string;
      kind: "recurring";
      source: ImportSource;
      filename: string | null;
      items: RecurringImportItem[];
      summary: RecurringImportSummary;
    };

const FREQ_SHORT: Record<string, string> = {
  weekly: "Semanal",
  biweekly: "Quincenal",
  monthly: "Mensual",
  yearly: "Anual",
};

async function prepareImage(file: File): Promise<File> {
  if (file.size <= 2.5 * 1024 * 1024) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const maxDim = 1800;
    const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    bitmap.close?.();
    if (!blob) return file;
    return new File([blob], `${file.name.replace(/\.[^.]+$/, "") || "foto"}.jpg`, { type: "image/jpeg" });
  } catch {
    return file;
  }
}

export function ImportModal({
  open,
  onClose,
  onImported,
}: {
  open: boolean;
  onClose: () => void;
  onImported: () => Promise<void> | void;
}) {
  const modal = useModal();
  const [file, setFile] = useState<File | null>(null);
  const [hint, setHint] = useState("");
  const [inputKey, setInputKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");
  const [batch, setBatch] = useState<PreviewBatch | null>(null);

  useEffect(() => {
    if (open) {
      setFile(null);
      setHint("");
      setError("");
      setBatch(null);
      setBusy(false);
      setConfirming(false);
      setInputKey((k) => k + 1);
    }
  }, [open]);

  async function closeAndDiscard() {
    if (batch) {
      const pending = batch;
      setBatch(null);
      const url = pending.kind === "recurring" ? `/api/recurring-imports/${pending.id}/cancel` : `/api/imports/${pending.id}/cancel`;
      void apiFetch(url, "POST").catch(() => undefined);
    }
    onClose();
  }

  async function analyze(e: React.FormEvent) {
    e.preventDefault();
    if (!file) {
      setError("Selecciona un archivo Excel (.xlsx), CSV o una foto.");
      return;
    }
    setBusy(true);
    setError("");
    setBatch(null);
    try {
      const isImage = (file.type || "").startsWith("image/");
      const prepared = isImage ? await prepareImage(file) : file;
      if (prepared.size > 4 * 1024 * 1024) {
        throw new Error("El archivo es demasiado grande (máximo 4 MB).");
      }
      const form = new FormData();
      form.append("file", prepared);
      if (hint.trim()) form.append("hint", hint.trim());
      const res = await fetch("/api/imports", { method: "POST", body: form });
      if (res.status === 401) {
        window.location.href = "/login";
        return;
      }
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || "No pude procesar el archivo.");
      const raw = json.batch as PreviewBatch;
      setBatch(
        raw.kind === "recurring"
          ? { ...raw, kind: "recurring" }
          : { ...(raw as Omit<Extract<PreviewBatch, { kind: "one-off" }>, "kind">), kind: "one-off" },
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "No pude procesar el archivo.");
    } finally {
      setBusy(false);
    }
  }

  async function confirmBatch() {
    if (!batch) return;
    setConfirming(true);
    setError("");
    const pending = batch;
    try {
      if (pending.kind === "recurring") {
        const res = await apiFetch<{ created: number }>(`/api/recurring-imports/${pending.id}/confirm`, "POST");
        setBatch(null);
        onClose();
        await onImported();
        await modal.alert({
          title: "Recurrentes creados",
          message: `Se crearon ${res.created} regla(s) recurrente(s). Te avisaré cuando llegue cada pago.`,
          tone: "success",
        });
      } else {
        const res = await apiFetch<{ inserted: number }>(`/api/imports/${pending.id}/confirm`, "POST");
        setBatch(null);
        onClose();
        await onImported();
        await modal.alert({
          title: "Importación confirmada",
          message: `Se agregaron ${res.inserted} movimiento(s) a tu cuenta.`,
          tone: "success",
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "No pude confirmar la importación.");
    } finally {
      setConfirming(false);
    }
  }

  async function cancelBatch() {
    if (!batch) return;
    setConfirming(true);
    setError("");
    const pending = batch;
    try {
      const url = pending.kind === "recurring" ? `/api/recurring-imports/${pending.id}/cancel` : `/api/imports/${pending.id}/cancel`;
      await apiFetch(url, "POST");
      setBatch(null);
      onClose();
      await modal.alert({
        title: pending.kind === "recurring" ? "Importación de recurrentes cancelada" : "Importación cancelada",
        message: "No se guardó nada.",
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "No pude cancelar la importación.");
    } finally {
      setConfirming(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!busy && !confirming) void closeAndDiscard();
      }}
      title={batch?.kind === "recurring" ? "Importar recurrentes" : "Importar movimientos"}
      subtitle={
        batch?.kind === "recurring"
          ? "Revisa los conceptos; nada se guarda hasta confirmar."
          : "Excel (.xlsx), CSV o foto de cuaderno · nada se guarda hasta confirmar"
      }
      size={batch ? "xl" : "md"}
    >
      {!batch ? (
        <form onSubmit={analyze} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="label">Archivo o foto</label>
              <input
                key={inputKey}
                type="file"
                accept=".xlsx,.csv,.tsv,.txt,image/*"
                className="input"
                onChange={(e) => {
                  setFile(e.target.files?.[0] || null);
                  setError("");
                }}
              />
              <p className="text-[11px] text-muted mt-1">
                Máximo 4 MB. Si es un .xls antiguo, guárdalo como .xlsx o .csv.
              </p>
            </div>
            <div>
              <label className="label">Contexto o instrucciones</label>
              <input
                className="input"
                value={hint}
                onChange={(e) => setHint(e.target.value)}
                placeholder="Ej. son gastos recurrentes, ignora fechas del cuadro…"
                maxLength={800}
              />
              <p className="text-[11px] text-muted mt-1">
                Si escribes “recurrentes”, “cada mes” o “gastos fijos”, se crearán reglas recurrentes respetando tus
                filtros e instrucciones.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button className="btn btn-primary" disabled={busy || !file}>
              {busy ? "Analizando…" : "Analizar archivo"}
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => void closeAndDiscard()} disabled={busy}>
              Cerrar
            </button>
            {busy && <span className="text-[11px] text-muted">Esto puede tardar unos segundos…</span>}
            {error && <span className="text-[11px] text-negative">{error}</span>}
          </div>
        </form>
      ) : (
        <div className="space-y-3">
          {batch.kind === "recurring" ? (
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-md border border-line bg-elevated p-2">
                <div className="text-[10px] text-muted uppercase">Conceptos recurrentes</div>
                <div className="text-base font-bold text-ink">{batch.summary.count}</div>
              </div>
              <div className="rounded-md border border-line bg-accent-soft p-2">
                <div className="text-[10px] text-accent uppercase">Total mensual estimado</div>
                <div className="text-base font-bold text-accent">{formatCOP(batch.summary.monthlyTotal)}</div>
              </div>
              <div className="rounded-md border border-line bg-warning-soft p-2">
                <div className="text-[10px] text-warning uppercase">Advertencias</div>
                <div className="text-base font-bold text-warning">{batch.summary.warnings}</div>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
              <div className="rounded-md border border-line bg-elevated p-2">
                <div className="text-[10px] text-muted uppercase">Movimientos</div>
                <div className="text-base font-bold text-ink">{batch.summary.count}</div>
              </div>
              <div className="rounded-md border border-line bg-positive-soft p-2">
                <div className="text-[10px] text-positive uppercase">Ingresos ({batch.summary.incomeCount})</div>
                <div className="text-base font-bold text-positive">{formatCOP(batch.summary.incomeTotal)}</div>
              </div>
              <div className="rounded-md border border-line bg-negative-soft p-2">
                <div className="text-[10px] text-negative uppercase">Gastos ({batch.summary.expenseCount})</div>
                <div className="text-base font-bold text-negative">{formatCOP(batch.summary.expenseTotal)}</div>
              </div>
              <div className="rounded-md border border-line bg-warning-soft p-2">
                <div className="text-[10px] text-warning uppercase">Advertencias</div>
                <div className="text-base font-bold text-warning">{batch.summary.warnings}</div>
              </div>
            </div>
          )}

          {batch.kind === "recurring" ? (
            <div className="overflow-auto max-h-[40vh] rounded-md border border-line">
              <table className="w-full text-xs">
                <thead className="table-head sticky top-0">
                  <tr>
                    <th className="text-left font-semibold px-2.5 py-2">Concepto</th>
                    <th className="text-left font-semibold px-2.5 py-2">Tipo</th>
                    <th className="text-right font-semibold px-2.5 py-2">Monto</th>
                    <th className="text-left font-semibold px-2.5 py-2">Frecuencia</th>
                    <th className="text-right font-semibold px-2.5 py-2">Día</th>
                    <th className="text-left font-semibold px-2.5 py-2">Categoría</th>
                    <th className="text-left font-semibold px-2.5 py-2">Cuenta</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {batch.items.map((item, index) => (
                    <tr key={index} className="align-top hover:bg-elevated/60">
                      <td className="px-2.5 py-1.5 font-medium text-ink">
                        {item.name}
                        {item.warning && (
                          <div className="text-[10px] font-normal text-warning mt-0.5 inline-flex items-start gap-1">
                            <ExclamationTriangleIcon className="h-3 w-3 shrink-0 mt-px" />
                            <span>{item.warning}</span>
                          </div>
                        )}
                      </td>
                      <td className="px-2.5 py-1.5 whitespace-nowrap text-muted">
                        {item.type === "income" ? "Ingreso" : "Gasto"}
                      </td>
                      <td
                        className={`px-2.5 py-1.5 text-right font-semibold whitespace-nowrap ${
                          item.type === "income" ? "text-positive" : "text-negative"
                        }`}
                      >
                        {item.type === "income" ? "+" : "−"} {formatCOP(item.amount)}
                      </td>
                      <td className="px-2.5 py-1.5 text-muted">{FREQ_SHORT[item.frequency] || item.frequency}</td>
                      <td className="px-2.5 py-1.5 text-right text-muted whitespace-nowrap">
                        {item.frequency === "monthly"
                          ? formatDaysOfMonth(
                              normalizeDaysOfMonth(
                                item.days_of_month && item.days_of_month.length
                                  ? item.days_of_month
                                  : [item.day_of_month],
                              ),
                            )
                          : "—"}
                      </td>
                      <td className="px-2.5 py-1.5 text-muted">{item.category_name}</td>
                      <td className="px-2.5 py-1.5 text-muted">{item.account_name}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="overflow-auto max-h-[40vh] rounded-md border border-line">
              <table className="w-full text-xs">
                <thead className="table-head sticky top-0">
                  <tr>
                    <th className="text-left font-semibold px-2.5 py-2">Fecha</th>
                    <th className="text-left font-semibold px-2.5 py-2">Tipo</th>
                    <th className="text-left font-semibold px-2.5 py-2">Descripción</th>
                    <th className="text-left font-semibold px-2.5 py-2">Categoría</th>
                    <th className="text-left font-semibold px-2.5 py-2">Cuenta</th>
                    <th className="text-right font-semibold px-2.5 py-2">Monto</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {batch.items.map((item, index) => (
                    <tr key={index} className="align-top hover:bg-elevated/60">
                      <td className="px-2.5 py-1.5 whitespace-nowrap text-muted">{formatDateHuman(item.occurred_on)}</td>
                      <td className="px-2.5 py-1.5 whitespace-nowrap text-muted">
                        {item.type === "income" ? "Ingreso" : "Gasto"}
                      </td>
                      <td className="px-2.5 py-1.5 font-medium text-ink">
                        {item.description}
                        {item.warning && (
                          <div className="text-[10px] font-normal text-warning mt-0.5 inline-flex items-start gap-1">
                            <ExclamationTriangleIcon className="h-3 w-3 shrink-0 mt-px" />
                            <span>{item.warning}</span>
                          </div>
                        )}
                      </td>
                      <td className="px-2.5 py-1.5 text-muted">{item.category_name}</td>
                      <td className="px-2.5 py-1.5 text-muted">{item.account_name}</td>
                      <td
                        className={`px-2.5 py-1.5 text-right font-semibold whitespace-nowrap ${
                          item.type === "income" ? "text-positive" : "text-negative"
                        }`}
                      >
                        {item.type === "income" ? "+" : "−"} {formatCOP(item.amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => void confirmBatch()} disabled={confirming} className="btn btn-primary">
              {batch.kind === "recurring" ? (
                <ArrowPathIcon className="h-3.5 w-3.5" />
              ) : (
                <CheckIcon className="h-3.5 w-3.5" />
              )}
              {confirming
                ? "Procesando…"
                : batch.kind === "recurring"
                  ? `Crear ${batch.items.length} recurrente(s)`
                  : `Confirmar importación (${batch.items.length})`}
            </button>
            <button type="button" onClick={() => void cancelBatch()} disabled={confirming} className="btn btn-ghost">
              <XMarkIcon className="h-3.5 w-3.5" />
              Cancelar
            </button>
            {error && <span className="text-[11px] text-negative">{error}</span>}
          </div>
        </div>
      )}
    </Modal>
  );
}
