import type { Frequency } from "./types";

export const FREQUENCY_LABELS: Record<Frequency, string> = {
  weekly: "Semanal",
  biweekly: "Quincenal",
  monthly: "Mensual",
  yearly: "Anual",
};

export interface RecurringTemplate {
  key: string;
  name: string;
  type: "expense" | "income";
  categoryName: string;
  frequency: Frequency;
  dayOfMonth: number;
  hint: string;
}

export const RECURRING_TEMPLATES: RecurringTemplate[] = [
  {
    key: "arriendo",
    name: "Arriendo",
    type: "expense",
    categoryName: "Hogar",
    frequency: "monthly",
    dayOfMonth: 1,
    hint: "Pago mensual del arriendo o administración",
  },
  {
    key: "servicios",
    name: "Servicios públicos",
    type: "expense",
    categoryName: "Servicios",
    frequency: "monthly",
    dayOfMonth: 5,
    hint: "Luz, agua, gas",
  },
  {
    key: "internet",
    name: "Internet / celular",
    type: "expense",
    categoryName: "Servicios",
    frequency: "monthly",
    dayOfMonth: 10,
    hint: "Plan de internet, datos o celular",
  },
  {
    key: "streaming",
    name: "Streaming",
    type: "expense",
    categoryName: "Entretenimiento",
    frequency: "monthly",
    dayOfMonth: 15,
    hint: "Netflix, Spotify, Disney, etc.",
  },
  {
    key: "transporte",
    name: "Transporte",
    type: "expense",
    categoryName: "Transporte",
    frequency: "monthly",
    dayOfMonth: 1,
    hint: "Gasolina, Transmilenio, pasajes",
  },
  {
    key: "nomina",
    name: "Nómina",
    type: "income",
    categoryName: "Ingresos",
    frequency: "monthly",
    dayOfMonth: 28,
    hint: "Salario o pago mensual recibido",
  },
  {
    key: "aseo",
    name: "Aseo",
    type: "expense",
    categoryName: "Hogar",
    frequency: "monthly",
    dayOfMonth: 1,
    hint: "Servicio de aseo o limpieza",
  },
  {
    key: "seguros",
    name: "Seguros",
    type: "expense",
    categoryName: "Otros gastos",
    frequency: "monthly",
    dayOfMonth: 10,
    hint: "Seguro de salud, auto, hogar o vida",
  },
];

export function findRecurringTemplate(key: string): RecurringTemplate | null {
  return RECURRING_TEMPLATES.find((template) => template.key === key) ?? null;
}
