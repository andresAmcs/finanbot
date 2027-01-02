import assert from "node:assert/strict";
import test from "node:test";
import { advanceDueForRule, formatDaysOfMonth, normalizeDaysOfMonth } from "../src/lib/recurrence";
import { detectRecurringIntent } from "../src/lib/recurring-intent";
import { nextDueFor } from "../src/lib/recurring";
import type { AccountRow, CategoryRow } from "../src/lib/types";

const accounts = [
  { id: "a1", name: "Efectivo" },
  { id: "a2", name: "Nequi / Daviplanta" },
] as AccountRow[];

const categories = [
  { id: "c1", name: "Alimentación", kind: "expense", keywords: ["café"] },
  { id: "c2", name: "Hogar", kind: "expense", keywords: ["arriendo"] },
  { id: "c3", name: "Entretenimiento", kind: "expense", keywords: ["netflix"] },
  { id: "c4", name: "Otros gastos", kind: "expense", keywords: [] },
  { id: "c5", name: "Ingresos", kind: "income", keywords: ["nómina", "sueldo"] },
  { id: "c6", name: "Otros ingresos", kind: "income", keywords: [] },
] as CategoryRow[];

const today = "2026-12-23";

test("detecta recurrentes mensuales con día explícito", () => {
  const intent = detectRecurringIntent("arriendo 1.200.000 cada mes el día 5", accounts, categories, today);
  assert.ok(intent);
  assert.equal(intent.name, "Arriendo");
  assert.equal(intent.type, "expense");
  assert.equal(intent.amount, 1200000);
  assert.equal(intent.frequency, "monthly");
  assert.equal(intent.dayOfMonth, 5);
  assert.equal(intent.categoryName, "Hogar");
  assert.equal(intent.nextDue, "2027-01-05");
});

test("detecta recurrentes quincenales de ingreso", () => {
  const intent = detectRecurringIntent("nómina 4.200.000 quincenal", accounts, categories, today);
  assert.ok(intent);
  assert.equal(intent.type, "income");
  assert.equal(intent.frequency, "biweekly");
  assert.equal(intent.dayOfMonth, null);
  assert.equal(intent.categoryName, "Ingresos");
});

test("infiere día de hoy si no se especifica", () => {
  const intent = detectRecurringIntent("netflix 35.000 mensual", accounts, categories, today);
  assert.ok(intent);
  assert.equal(intent.frequency, "monthly");
  assert.equal(intent.dayOfMonth, 23);
  assert.equal(intent.categoryName, "Entretenimiento");
});

test("no convierte en recurrente una frase con tipo incierto o sin monto", () => {
  assert.equal(detectRecurringIntent("faltan 20000 de mi mamá cada mes", accounts, categories, today), null);
  assert.equal(detectRecurringIntent("arriendo cada mes", accounts, categories, today), null);
});

test("nextDueFor calcula la próxima fecha mensual respetando el día", () => {
  assert.equal(nextDueFor("monthly", 5, "2026-12-23"), "2027-01-05");
  assert.equal(nextDueFor("monthly", 28, "2026-12-23"), "2026-12-28");
  assert.equal(nextDueFor("weekly", null, "2026-12-23"), "2026-12-30");
});

test("soporta varios días de pago en una misma regla mensual", () => {
  assert.deepEqual(normalizeDaysOfMonth("15, 1, 15"), [1, 15]);
  assert.equal(formatDaysOfMonth([1, 15]), "1 y 15");
  assert.equal(nextDueFor("monthly", [1, 15], "2027-01-01"), "2027-01-01");
  assert.equal(nextDueFor("monthly", [1, 15], "2027-01-10"), "2027-01-15");
  assert.equal(nextDueFor("monthly", [1, 15], "2027-01-20"), "2027-02-01");
  assert.equal(advanceDueForRule("2027-01-01", "monthly", [1, 15]), "2027-01-15");
  assert.equal(advanceDueForRule("2027-01-15", "monthly", [1, 15]), "2027-02-01");
});
