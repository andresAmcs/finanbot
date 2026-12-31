import { escapeHtml, formatDateHuman, formatCOP } from "../format";
import { bold } from "../telegram";
import type { ImportItem, ImportSource } from "../types";
import { summarizeImport } from "./extract";

export function importSourceLabel(source: ImportSource): string {
  switch (source) {
    case "telegram_audio":
      return "Nota de voz";
    case "telegram_photo":
      return "Foto";
    case "telegram_file":
      return "Archivo";
    case "web_photo":
      return "Foto";
    case "web_file":
      return "Archivo";
  }
}

function itemLine(index: number, item: ImportItem): string {
  const type = item.type === "income" ? "Ingreso" : "Gasto";
  const sign = item.type === "income" ? "+" : "−";
  const warn = item.warning ? " ⚠️" : "";
  const description = item.description.length > 60 ? `${item.description.slice(0, 59)}…` : item.description;
  const category = item.category_name.length > 30 ? `${item.category_name.slice(0, 29)}…` : item.category_name;
  const account = item.account_name.length > 30 ? `${item.account_name.slice(0, 29)}…` : item.account_name;
  return `${index + 1}. ${formatDateHuman(item.occurred_on)} · ${type} · ${bold(`${sign}${formatCOP(item.amount)}`)} · ${escapeHtml(description)} · ${escapeHtml(category)} · ${escapeHtml(account)}${warn}`;
}

/** Mensaje de vista previa para Telegram (HTML). No guarda nada aún. */
export function formatImportPreview(source: ImportSource, filename: string | null, items: ImportItem[]): string {
  const summary = summarizeImport(items);
  const lines = [
    bold("📥 Importación lista"),
    `${importSourceLabel(source)}${filename ? ` · ${escapeHtml(filename.slice(0, 60))}` : ""}`,
    "",
    `Encontré ${bold(String(summary.count))} movimiento(s):`,
    `• Ingresos: ${summary.incomeCount} por ${bold(formatCOP(summary.incomeTotal))}`,
    `• Gastos: ${summary.expenseCount} por ${bold(formatCOP(summary.expenseTotal))}`,
  ];
  if (summary.warnings > 0) {
    lines.push(`• Advertencias: ${summary.warnings} ⚠️`);
  }

  const maxShown = 12;
  const shown = items.slice(0, maxShown);
  lines.push("", bold(shown.length < items.length ? `Detalle (mostrando ${shown.length} de ${items.length})` : "Detalle"));
  shown.forEach((item, index) => lines.push(itemLine(index, item)));

  const warned = items
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => item.warning)
    .slice(0, 5);
  if (warned.length) {
    lines.push("");
    for (const { item, index } of warned) {
      const warning = item.warning!.length > 120 ? `${item.warning!.slice(0, 119)}…` : item.warning!;
      lines.push(`⚠️ ${index + 1}. ${escapeHtml(item.description.slice(0, 40))}: ${escapeHtml(warning)}`);
    }
  }

  lines.push("", "Nada se ha guardado todavía. Confirma para agregarlos a tus movimientos.");
  return lines.join("\n");
}
