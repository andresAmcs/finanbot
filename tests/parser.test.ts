import assert from "node:assert/strict";
import test from "node:test";
import { addDays, todayInBogota } from "../src/lib/format";
import { extractAmounts, extractDate, parseWithRules } from "../src/lib/parser/rules";
import type { AccountRow, CategoryRow } from "../src/lib/types";

const accounts = [
  { id: "a1", name: "Efectivo" },
  { id: "a2", name: "Tarjeta débito" },
  { id: "a3", name: "Tarjeta crédito" },
  { id: "a4", name: "Nequi / Daviplanta" },
  { id: "a5", name: "Ahorros / inversión" },
] as AccountRow[];

const categories = [
  { id: "c1", name: "Alimentación", kind: "expense", keywords: ["café", "almuerzo", "d1"] },
  { id: "c2", name: "Transporte", kind: "expense", keywords: ["taxi", "transmilenio"] },
  { id: "c3", name: "Hogar", kind: "expense", keywords: ["arriendo"] },
  { id: "c4", name: "Otros gastos", kind: "expense", keywords: [] },
  { id: "c5", name: "Ingresos", kind: "income", keywords: ["nómina", "sueldo"] },
  { id: "c6", name: "Otros ingresos", kind: "income", keywords: [] },
] as CategoryRow[];

const ctx = { accounts, categories, today: "2026-12-23" };

test("extrae montos en formato colombiano", () => {
  assert.equal(extractAmounts("café 3.500")[0].value, 3500);
  assert.equal(extractAmounts("arriendo $1.200.000")[0].value, 1200000);
  assert.equal(extractAmounts("algo 45,50")[0].value, 45.5);
  assert.equal(extractAmounts("taxi 18k")[0].value, 18000);
  assert.equal(extractAmounts("venta 1.5M")[0].value, 1500000);
  assert.equal(extractAmounts("el 12/03 pagué 20.000").length, 1);
});

test("extrae fechas relativas y absolutas", () => {
  assert.equal(extractDate("pagué ayer", "2026-12-23")?.date, "2026-12-22");
  assert.equal(extractDate("hace 3 días", "2026-12-23")?.date, "2026-12-20");
  assert.equal(extractDate("12/03/2026", "2026-12-23")?.date, "2026-03-12");
  assert.equal(extractDate("hoy", "2026-12-23")?.date, "2026-12-23");
});

test("interpreta gasto simple con categoría y cuenta", () => {
  const r = parseWithRules("café 3.500 nequi", ctx);
  assert.equal(r.type, "expense");
  assert.equal(r.amount, 3500);
  assert.equal(r.description, "Café");
  assert.equal(r.categoryName, "Alimentación");
  assert.equal(r.accountName, "Nequi / Daviplanta");
  assert.equal(r.needsReview, false);
  assert.equal(r.occurredOn, "2026-12-23");
});

test("interpreta ingreso con fecha relativa", () => {
  const r = parseWithRules("recibí nómina 4.200.000 ayer débito", ctx);
  assert.equal(r.type, "income");
  assert.equal(r.amount, 4200000);
  assert.equal(r.categoryName, "Ingresos");
  assert.equal(r.accountName, "Tarjeta débito");
  assert.equal(r.occurredOn, addDays("2026-12-23", -1));
});

test("interpreta transferencia entre dos cuentas", () => {
  const r = parseWithRules("transferí 50.000 de efectivo a nequi", ctx);
  assert.equal(r.type, "transfer");
  assert.equal(r.amount, 50000);
  assert.equal(r.accountName, "Efectivo");
});

test("montos abreviados y fecha hoy", () => {
  const r = parseWithRules("pagué taxi 18k hoy", ctx);
  assert.equal(r.amount, 18000);
  assert.equal(r.categoryName, "Transporte");
  assert.equal(r.description, "Taxi");
  assert.equal(r.occurredOn, todayInBogota(new Date("2026-12-23T15:00:00Z")));
});

test("marca como incierto el tipo cuando no hay señal clara de gasto o ingreso", () => {
  const mamita = parseWithRules("faltan los 20000 de mi mamá", ctx);
  assert.equal(mamita.amount, 20000);
  assert.equal(mamita.typeUncertain, true);
  assert.equal(mamita.needsReview, true);

  const soloMonto = parseWithRules("20000", ctx);
  assert.equal(soloMonto.typeUncertain, true);
});

test("no marca incierto cuando el tipo es explícito o lo da una categoría clara", () => {
  const cafe = parseWithRules("café 3.500 nequi", ctx);
  assert.equal(cafe.type, "expense");
  assert.equal(cafe.typeUncertain, false);

  const arriendo = parseWithRules("arriendo 1.200.000", ctx);
  assert.equal(arriendo.type, "expense");
  assert.equal(arriendo.typeUncertain, false);

  const nomina = parseWithRules("recibí 50.000 de mi mamá", ctx);
  assert.equal(nomina.type, "income");
  assert.equal(nomina.typeUncertain, false);

  const pagoRecibido = parseWithRules("me pagaron el arriendo 1.200.000", ctx);
  assert.equal(pagoRecibido.type, "income");
  assert.equal(pagoRecibido.typeUncertain, false);
});
