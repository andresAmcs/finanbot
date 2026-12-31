"use client";

import Link from "next/link";
import { useState } from "react";
import { AppShell } from "@/components/AppShell";
import { formatCOP, formatDateHuman } from "@/lib/format";
import { apiFetch, useData } from "@/lib/use-data";
import type { ImportItem, ImportSource, ImportSummary } from "@/lib/types";

interface PreviewBatch {
  id: string;
  source: ImportSource;
  filename: string | null;
  items: ImportItem[];
  summary: ImportSummary;
}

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

function sourceLabel(source: ImportSource): string {
  return source === "web_photo" ? "Foto" : "Archivo";
}

export default function ImportarPage() {
  const { data, loading, error } = useData();
  const [file, setFile] = useState<File | null>(null);
  const [hint, setHint] = useState("");
  const [inputKey, setInputKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [formError, setFormError] = useState("");
  const [done, setDone] = useState("");
  const [batch, setBatch] = useState<PreviewBatch | null>(null);

  if (loading && !data) return <AppShell><p className="text-sm text-slate-500">Cargando…</p></AppShell>;
  if (error && !data) return <AppShell><p className="text-sm text-rose-600">{error}</p></AppShell>;
  if (!data) return null;

  function resetAll() {
    setFile(null);
    setHint("");
    setBatch(null);
    setError("");
    setDone("");
    setInputKey((k) => k + 1);
  }

  function setError(message: string) {
    setFormError(message);
  }

  async function analyze(e: React.FormEvent) {
    e.preventDefault();
    if (!file) {
      setFormError("Selecciona un archivo Excel (.xlsx), CSV o una foto.");
      return;
    }
    setBusy(true);
    setFormError("");
    setDone("");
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
      setBatch(json.batch as PreviewBatch);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "No pude procesar el archivo.");
    } finally {
      setBusy(false);
    }
  }

  async function confirmBatch() {
    if (!batch) return;
    setConfirming(true);
    setFormError("");
    try {
      const res = await apiFetch<{ inserted: number }>(`/api/imports/${batch.id}/confirm`, "POST");
      setDone(`✅ Importación confirmada: se agregaron ${res.inserted} movimiento(s).`);
      setBatch(null);
      setFile(null);
      setHint("");
      setInputKey((k) => k + 1);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "No pude confirmar la importación.");
    } finally {
      setConfirming(false);
    }
  }

  async function cancelBatch() {
    if (!batch) return;
    setConfirming(true);
    setFormError("");
    try {
      await apiFetch(`/api/imports/${batch.id}/cancel`, "POST");
      setDone("Importación cancelada. No se guardó nada.");
      setBatch(null);
      setFile(null);
      setHint("");
      setInputKey((k) => k + 1);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "No pude cancelar la importación.");
    } finally {
      setConfirming(false);
    }
  }

  return (
    <AppShell userName={data.user.first_name}>
      <div className="space-y-5">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Importar movimientos</h1>
          <p className="text-sm text-slate-500">
            Sube un Excel (.xlsx), CSV o una foto de tu cuaderno. La IA extrae los movimientos y tú confirmas antes de guardarlos.
            También puedes enviar notas de voz, fotos o archivos al bot de Telegram.
          </p>
        </div>

        {done && (
          <div className="card p-4 border-emerald-200 bg-emerald-50 flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-emerald-800">{done}</p>
            <div className="flex gap-2">
              <Link href="/movimientos" className="btn btn-primary">Ver movimientos</Link>
              <button type="button" onClick={resetAll} className="btn btn-ghost">Importar otro</button>
            </div>
          </div>
        )}

        {!batch && (
          <form onSubmit={analyze} className="card p-5 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="label">Archivo o foto</label>
                <input
                  key={inputKey}
                  type="file"
                  accept=".xlsx,.csv,.tsv,.txt,image/*"
                  className="input"
                  onChange={(e) => {
                    setFile(e.target.files?.[0] || null);
                    setFormError("");
                    setDone("");
                  }}
                />
                <p className="text-xs text-slate-500 mt-1">
                  Formatos: .xlsx, .csv o imagen (JPG/PNG). Máximo 4 MB. Si es un Excel antiguo .xls, guárdalo como .xlsx.
                </p>
              </div>
              <div>
                <label className="label">Contexto opcional</label>
                <input
                  className="input"
                  value={hint}
                  onChange={(e) => setHint(e.target.value)}
                  placeholder="Ej. tarjeta de crédito, solo gastos de diciembre…"
                  maxLength={300}
                />
                <p className="text-xs text-slate-500 mt-1">Ayuda a la IA a interpretar cuentas, fechas o categorías.</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <button className="btn btn-primary" disabled={busy || !file}>
                {busy ? "Analizando…" : "Analizar archivo"}
              </button>
              {busy && <span className="text-xs text-slate-500">Esto puede tardar unos segundos…</span>}
              {formError && <span className="text-xs text-rose-600">{formError}</span>}
            </div>
          </form>
        )}

        {batch && (
          <div className="card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-semibold">Vista previa de la importación</h2>
                <p className="text-xs text-slate-500">
                  {sourceLabel(batch.source)}{batch.filename ? ` · ${batch.filename}` : ""} · Nada se ha guardado todavía
                </p>
              </div>
              <button type="button" onClick={resetAll} disabled={confirming} className="btn btn-ghost">Cancelar</button>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="rounded-xl border border-slate-100 bg-slate-50 p-3">
                <div className="text-xs text-slate-500">Movimientos</div>
                <div className="text-lg font-bold">{batch.summary.count}</div>
              </div>
              <div className="rounded-xl border border-emerald-100 bg-emerald-50 p-3">
                <div className="text-xs text-emerald-700">Ingresos ({batch.summary.incomeCount})</div>
                <div className="text-lg font-bold text-emerald-700">{formatCOP(batch.summary.incomeTotal)}</div>
              </div>
              <div className="rounded-xl border border-rose-100 bg-rose-50 p-3">
                <div className="text-xs text-rose-700">Gastos ({batch.summary.expenseCount})</div>
                <div className="text-lg font-bold text-rose-700">{formatCOP(batch.summary.expenseTotal)}</div>
              </div>
              <div className="rounded-xl border border-amber-100 bg-amber-50 p-3">
                <div className="text-xs text-amber-700">Advertencias</div>
                <div className="text-lg font-bold text-amber-700">{batch.summary.warnings}</div>
              </div>
            </div>

            <div className="overflow-auto max-h-[520px] rounded-xl border border-slate-100">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs uppercase text-slate-500 sticky top-0">
                  <tr>
                    <th className="text-left font-semibold px-4 py-3">Fecha</th>
                    <th className="text-left font-semibold px-4 py-3">Tipo</th>
                    <th className="text-left font-semibold px-4 py-3">Descripción</th>
                    <th className="text-left font-semibold px-4 py-3">Categoría</th>
                    <th className="text-left font-semibold px-4 py-3">Cuenta</th>
                    <th className="text-right font-semibold px-4 py-3">Monto</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {batch.items.map((item, index) => (
                    <tr key={index} className="align-top hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 whitespace-nowrap text-slate-600">{formatDateHuman(item.occurred_on)}</td>
                      <td className="px-4 py-2.5 whitespace-nowrap text-slate-600">{item.type === "income" ? "Ingreso" : "Gasto"}</td>
                      <td className="px-4 py-2.5 font-medium">
                        {item.description}
                        {item.warning && <div className="text-xs font-normal text-amber-600 mt-0.5">⚠️ {item.warning}</div>}
                      </td>
                      <td className="px-4 py-2.5 text-slate-600">{item.category_name}</td>
                      <td className="px-4 py-2.5 text-slate-600">{item.account_name}</td>
                      <td className={`px-4 py-2.5 text-right font-semibold whitespace-nowrap ${item.type === "income" ? "text-emerald-600" : "text-rose-600"}`}>
                        {item.type === "income" ? "+" : "−"} {formatCOP(item.amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-4">
              <button type="button" onClick={confirmBatch} disabled={confirming} className="btn btn-primary">
                {confirming ? "Procesando…" : `✅ Confirmar importación (${batch.items.length})`}
              </button>
              <button type="button" onClick={cancelBatch} disabled={confirming} className="btn btn-ghost">
                ❌ Cancelar
              </button>
              {formError && <span className="text-xs text-rose-600">{formError}</span>}
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
