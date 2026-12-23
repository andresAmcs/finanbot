import type { UserSettings } from "./types";

export const DEFAULT_SETTINGS: UserSettings = {
  reminder_enabled: true,
  reminder_time: "20:00",
  summary_enabled: true,
  summary_frequency: "weekly",
  summary_time: "21:00",
  summary_weekday: 0,
  budget_alert_pct: 80,
  global_budget: 0,
  llm_enabled: false,
  notifications_enabled: true,
};

export function mergeSettings(raw: Partial<UserSettings> | null | undefined): UserSettings {
  return { ...DEFAULT_SETTINGS, ...(raw || {}) };
}

export const DEFAULT_ACCOUNTS = [
  { name: "Efectivo", type: "cash", color: "#10b981", icon: "banknote", sort_order: 1 },
  { name: "Tarjeta débito", type: "debit", color: "#3b82f6", icon: "credit-card", sort_order: 2 },
  { name: "Tarjeta crédito", type: "credit", color: "#f59e0b", icon: "credit-card", sort_order: 3 },
  { name: "Nequi / Daviplanta", type: "wallet", color: "#ec4899", icon: "smartphone", sort_order: 4 },
  { name: "Ahorros / inversión", type: "savings", color: "#8b5cf6", icon: "piggy-bank", sort_order: 5 },
] as const;

export const DEFAULT_CATEGORIES: Array<{
  name: string;
  kind: "expense" | "income";
  icon: string;
  color: string;
  keywords: string[];
  sort_order: number;
}> = [
  {
    name: "Alimentación",
    kind: "expense",
    icon: "utensils",
    color: "#f97316",
    keywords: ["café", "cafe", "desayuno", "almuerzo", "cena", "comida", "restaurante", "rappi", "domicilio", "pan", "supermercado", "éxito", "exito", "carulla", "d1", "ara", "tienda", "mercado", "pizza", "hamburguesa", "dominos", "stuarts", "juan north", "crepes & waffles"],
    sort_order: 1,
  },
  {
    name: "Transporte",
    kind: "expense",
    icon: "bus",
    color: "#0ea5e9",
    keywords: ["transmilenio", "tm", "taxi", "uber", "cabify", "didi", "gasolina", "combustible", "parqueadero", "peaje", "bus", "metro", "bici", "transporte", "pasaje"],
    sort_order: 2,
  },
  {
    name: "Hogar",
    kind: "expense",
    icon: "home",
    color: "#8b5cf6",
    keywords: ["arriendo", "alquiler", "administración", "administracion", "aseo", "limpieza", "muebles", "hogar", "reparación", "reparacion", "ferretería", "homecenter"],
    sort_order: 3,
  },
  {
    name: "Servicios",
    kind: "expense",
    icon: "zap",
    color: "#eab308",
    keywords: ["luz", "energía", "energia", "agua", "gas", "internet", "claro", "movistar", "tigo", "etb", "celular", "telefonía", "telefonia", "recibo", "servicio público", "servicio publico"],
    sort_order: 4,
  },
  {
    name: "Salud",
    kind: "expense",
    icon: "heart",
    color: "#ef4444",
    keywords: ["medico", "médico", "farmacia", "medicamento", "droguería", "drogueria", "hospital", "clínica", "clinica", "eps", "odontólogo", "gimnasio", "salud", "consulta"],
    sort_order: 5,
  },
  {
    name: "Entretenimiento",
    kind: "expense",
    icon: "film",
    color: "#ec4899",
    keywords: ["cine", "netflix", "spotify", "disney", "prime", "hbo", "juego", "steam", "concierto", "bar", "cerveza", "fiesta", "entretenimiento", "apple music", "youtube"],
    sort_order: 6,
  },
  {
    name: "Compras",
    kind: "expense",
    icon: "shopping-bag",
    color: "#14b8a6",
    keywords: ["ropa", "zapatos", "compra", "amazon", "mercadolibre", "falabella", "éxito", "exito", "tecnología", "tecnologia", "celular nuevo", "regalo", "libro"],
    sort_order: 7,
  },
  {
    name: "Educación",
    kind: "expense",
    icon: "graduation-cap",
    color: "#6366f1",
    keywords: ["curso", "universidad", "colegio", "matrícula", "matricula", "libro", "plataforma", "udemy", "coursera", "educación", "educacion"],
    sort_order: 8,
  },
  {
    name: "Suscripciones",
    kind: "expense",
    icon: "refresh-cw",
    color: "#a855f7",
    keywords: ["suscripción", "suscripcion", "membership", "plan mensual", "chatgpt", "icloud", "google one"],
    sort_order: 9,
  },
  {
    name: "Otros gastos",
    kind: "expense",
    icon: "tag",
    color: "#64748b",
    keywords: [],
    sort_order: 99,
  },
  {
    name: "Ingresos",
    kind: "income",
    icon: "trending-up",
    color: "#22c55e",
    keywords: ["nómina", "nomina", "sueldo", "salario", "pago", "contrato", "freelance", "venta", "devolución", "devolucion", "reembolso", "intereses", "dividendo"],
    sort_order: 1,
  },
  {
    name: "Otros ingresos",
    kind: "income",
    icon: "plus-circle",
    color: "#84cc16",
    keywords: [],
    sort_order: 99,
  },
];

export const ACCOUNT_ALIASES: Record<string, string[]> = {
  Efectivo: ["efectivo", "billetes", "monedas", "cash", "en mano"],
  "Tarjeta débito": ["débito", "debito", "tarjeta debito", "tarjeta de debito", "cuenta", "banco", "cajero"],
  "Tarjeta crédito": ["crédito", "credito", "tarjeta credito", "tarjeta de credito", "visa", "mastercard"],
  "Nequi / Daviplanta": ["nequi", "daviplanta", "billetera", "billetera digital", "wallet"],
  "Ahorros / inversión": ["ahorros", "ahorro", "inversión", "inversion", "cdt", "fondo"],
};
