import type { InlineButton } from "../telegram";

export function mainMenu(): InlineButton[][] {
  return [
    [
      { text: "📊 Resumen", callback_data: "menu:resumen" },
      { text: "💳 Cuentas", callback_data: "menu:cuentas" },
    ],
    [
      { text: "🎯 Presupuestos", callback_data: "menu:presupuestos" },
      { text: "🔁 Recurrentes", callback_data: "menu:recurrentes" },
    ],
    [
      { text: "🏦 Préstamos", callback_data: "menu:prestamos" },
      { text: "⚙️ Ajustes", callback_data: "menu:ajustes" },
    ],
    [{ text: "❓ Ayuda", callback_data: "menu:ayuda" }],
  ];
}

export function txActions(shortTxId: string): InlineButton[][] {
  return [
    [
      { text: "✏️ Categoría", callback_data: `tx:cat:${shortTxId}` },
      { text: "💳 Cuenta", callback_data: `tx:acc:${shortTxId}` },
      { text: "↩️ Deshacer", callback_data: `tx:undo:${shortTxId}` },
    ],
    [{ text: "🔁 Hacer recurrente", callback_data: `tx:recurring:${shortTxId}` }],
  ];
}

export function settingsMenu(llmEnabled: boolean, notificationsEnabled: boolean): InlineButton[][] {
  return [
    [
      { text: "🔔 Recordatorio", callback_data: "set:open:rem" },
      { text: "📊 Resumen", callback_data: "set:open:sum" },
    ],
    [
      { text: "🎯 Presupuesto", callback_data: "set:open:budget" },
      { text: llmEnabled ? "🤖 IA: ON" : "🤖 IA: OFF", callback_data: "set:llm:toggle" },
    ],
    [
      { text: notificationsEnabled ? "🔕 Pausar avisos" : "🔔 Activar avisos", callback_data: "set:all:toggle" },
      { text: "🔐 Código web", callback_data: "menu:login" },
    ],
    [{ text: "✅ Listo", callback_data: "set:done" }],
  ];
}

export function reminderKeyboard(enabled: boolean): InlineButton[][] {
  return [
    [
      { text: enabled ? "⏸ Desactivar" : "▶️ Activar", callback_data: "set:rem:toggle" },
      { text: "🕒 Cambiar hora", callback_data: "set:edit:rem_time" },
    ],
    [{ text: "⬅️ Volver", callback_data: "set:home" }],
  ];
}

export function summaryKeyboard(
  enabled: boolean,
  frequency: "daily" | "weekly",
  weekday: number,
): InlineButton[][] {
  const rows: InlineButton[][] = [
    [
      { text: enabled ? "⏸ Desactivar" : "▶️ Activar", callback_data: "set:sum:toggle" },
      { text: frequency === "daily" ? "📅 Cambiar a semanal" : "📅 Cambiar a diario", callback_data: "set:sum:freq" },
    ],
    [{ text: "🕒 Cambiar hora", callback_data: "set:edit:sum_time" }],
  ];
  if (frequency === "weekly") {
    const labels = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
    const day = (i: number): InlineButton => ({
      text: i === weekday ? `✅ ${labels[i]}` : labels[i],
      callback_data: `set:sum:day:${i}`,
    });
    rows.push([day(1), day(2), day(3), day(4)]);
    rows.push([day(5), day(6), day(0)]);
  }
  rows.push([{ text: "⬅️ Volver", callback_data: "set:home" }]);
  return rows;
}

export function budgetKeyboard(): InlineButton[][] {
  return [
    [
      { text: "✏️ % de alerta", callback_data: "set:edit:budget_alert_pct" },
      { text: "✏️ Presupuesto global", callback_data: "set:edit:global_budget" },
    ],
    [{ text: "⬅️ Volver", callback_data: "set:home" }],
  ];
}
