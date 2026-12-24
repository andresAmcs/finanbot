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
      { text: "⚙️ Ajustes", callback_data: "menu:ajustes" },
      { text: "❓ Ayuda", callback_data: "menu:ayuda" },
    ],
    [{ text: "🔐 Código para entrar a la web", callback_data: "menu:login" }],
  ];
}

export function txActions(shortTxId: string): InlineButton[][] {
  return [
    [
      { text: "✏️ Categoría", callback_data: `tx:cat:${shortTxId}` },
      { text: "💳 Cuenta", callback_data: `tx:acc:${shortTxId}` },
      { text: "↩️ Deshacer", callback_data: `tx:undo:${shortTxId}` },
    ],
  ];
}

export function settingsKeyboard(llmEnabled: boolean, notificationsEnabled: boolean): InlineButton[][] {
  return [
    [
      { text: "🔔 Recordatorio −30m", callback_data: "set:rem:-30" },
      { text: "🔔 Recordatorio +30m", callback_data: "set:rem:+30" },
    ],
    [
      { text: "📊 Resumen diario/semanal", callback_data: "set:sum:freq" },
      { text: "🕒 Hora resumen ±30m", callback_data: "set:sum:+30" },
    ],
    [
      { text: "📅 Día del resumen", callback_data: "set:sum:day" },
      { text: notificationsEnabled ? "🔕 Pausar avisos" : "🔔 Activar avisos", callback_data: "set:all:toggle" },
    ],
    [
      { text: llmEnabled ? "🤖 IA: ON" : "🤖 IA: OFF", callback_data: "set:llm:toggle" },
      { text: "✅ Listo", callback_data: "set:done" },
    ],
  ];
}
