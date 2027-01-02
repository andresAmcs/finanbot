import { escapeHtml, formatCOP } from "../format";
import { markOnboardingStep } from "../onboarding";
import { formatDaysOfMonth, normalizeDaysOfMonth } from "../recurrence";
import { db } from "../supabase";
import { bold } from "../telegram";
import type { Frequency, ImportSource } from "../types";
import type { RecurringImportItem } from "./extract";

export class RecurringImportMigrationError extends Error {
  constructor() {
    super("Falta ejecutar la migración 011_recurring_import_batches.sql en Supabase SQL Editor");
    this.name = "RecurringImportMigrationError";
  }
}

function isMissing(error: { code?: string } | null | undefined): boolean {
  return Boolean(error && (error.code === "42P01" || error.code === "PGRST205" || error.code === "42883" || error.code === "PGRST202"));
}

export interface RecurringImportSummary {
  count: number;
  monthlyTotal: number;
  warnings: number;
}

const FREQUENCY_SHORT: Record<Frequency, string> = {
  weekly: "Semanal",
  biweekly: "Quincenal",
  monthly: "Mensual",
  yearly: "Anual",
};

export function monthlyEquivalent(item: RecurringImportItem): number {
  if (item.frequency === "weekly") return (item.amount * 52) / 12;
  if (item.frequency === "biweekly") return (item.amount * 26) / 12;
  if (item.frequency === "yearly") return item.amount / 12;
  const days = item.days_of_month?.length ?? 1;
  return item.amount * Math.max(1, days);
}

export function summarizeRecurringImport(items: RecurringImportItem[]): RecurringImportSummary {
  return {
    count: items.length,
    monthlyTotal: Math.round(items.reduce((sum, item) => sum + monthlyEquivalent(item), 0)),
    warnings: items.filter((item) => item.warning).length,
  };
}

export async function createRecurringImportBatch(
  userId: number,
  source: ImportSource,
  filename: string | null,
  items: RecurringImportItem[],
): Promise<{ id: string; items: RecurringImportItem[] }> {
  const { data, error } = await db()
    .from("recurring_import_batches")
    .insert({
      user_id: userId,
      source,
      filename: filename ? filename.slice(0, 200) : null,
      items,
    })
    .select("id, items")
    .single();
  if (error) {
    if (isMissing(error)) throw new RecurringImportMigrationError();
    throw error;
  }
  return { id: data.id as string, items: data.items as RecurringImportItem[] };
}

export async function getRecurringImportBatch(
  userId: number,
  batchId: string,
): Promise<{ id: string; status: string; items: RecurringImportItem[] } | null> {
  const { data, error } = await db()
    .from("recurring_import_batches")
    .select("id, status, items")
    .eq("id", batchId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) {
    if (isMissing(error)) throw new RecurringImportMigrationError();
    throw error;
  }
  if (!data) return null;
  return { id: data.id as string, status: data.status as string, items: data.items as RecurringImportItem[] };
}

export async function confirmRecurringImportBatch(
  userId: number,
  batchId: string,
): Promise<{ status: string; created?: number }> {
  const { data, error } = await db().rpc("confirm_recurring_import_batch", {
    p_batch_id: batchId,
    p_user_id: userId,
  });
  if (error) {
    if (isMissing(error)) throw new RecurringImportMigrationError();
    throw error;
  }
  const result = (data || { status: "error" }) as { status: string; created?: number };
  if (result.status === "ok") {
    try {
      await markOnboardingStep(userId, "recurring");
    } catch (err) {
      console.warn("[recurring-import] No se marcó onboarding:", err instanceof Error ? err.message : err);
    }
  }
  return result;
}

export async function cancelRecurringImportBatch(
  userId: number,
  batchId: string,
): Promise<{ status: string }> {
  const { data, error } = await db().rpc("cancel_recurring_import_batch", {
    p_batch_id: batchId,
    p_user_id: userId,
  });
  if (error) {
    if (isMissing(error)) throw new RecurringImportMigrationError();
    throw error;
  }
  return (data || { status: "error" }) as { status: string };
}

export function formatRecurringImportPreview(
  source: ImportSource,
  filename: string | null,
  items: RecurringImportItem[],
): string {
  const summary = summarizeRecurringImport(items);
  const sourceLabel =
    source === "telegram_audio"
      ? "Nota de voz"
      : source === "telegram_photo" || source === "web_photo"
        ? "Foto"
        : "Archivo";
  const lines = [
    bold("🔁 Recurrentes listos para crear"),
    `${sourceLabel}${filename ? ` · ${escapeHtml(filename.slice(0, 60))}` : ""}`,
    "",
    `Encontré ${bold(String(summary.count))} concepto(s) recurrente(s):`,
    `• Total mensual estimado: ${bold(formatCOP(summary.monthlyTotal))}`,
  ];
  if (summary.warnings > 0) lines.push(`• Advertencias: ${summary.warnings} ⚠️`);

  const shown = items.slice(0, 12);
  lines.push("", bold(shown.length < items.length ? `Detalle (mostrando ${shown.length} de ${items.length})` : "Detalle"));
  shown.forEach((item, index) => {
    const name = item.name.length > 60 ? `${item.name.slice(0, 59)}…` : item.name;
    const days = normalizeDaysOfMonth(item.days_of_month?.length ? item.days_of_month : [item.day_of_month]);
    const dayText =
      item.frequency === "monthly"
        ? days.length > 1
          ? ` · días ${formatDaysOfMonth(days)}`
          : ` · día ${days[0] ?? item.day_of_month}`
        : "";
    const sign = item.type === "income" ? "+" : "−";
    lines.push(
      `${index + 1}. ${escapeHtml(name)} · ${bold(`${sign}${formatCOP(item.amount)}`)} · ${FREQUENCY_SHORT[item.frequency]}${dayText} · ${escapeHtml(item.category_name)} · ${escapeHtml(item.account_name)}${item.warning ? " ⚠️" : ""}`,
    );
  });

  const warned = items.filter((item) => item.warning).slice(0, 5);
  if (warned.length) {
    lines.push("");
    for (const item of warned) {
      const warning = item.warning!.length > 120 ? `${item.warning!.slice(0, 119)}…` : item.warning!;
      lines.push(`⚠️ ${escapeHtml(item.name.slice(0, 40))}: ${escapeHtml(warning)}`);
    }
  }

  lines.push("", "Nada se ha guardado todavía. Confirma para crear las reglas recurrentes.");
  return lines.join("\n");
}
