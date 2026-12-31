import assert from "node:assert/strict";
import { test } from "node:test";
import { isFinanceQuestion } from "../src/lib/ai/finance-chat";

test("detecta preguntas libres sobre finanzas", () => {
  assert.equal(isFinanceQuestion("¿Cuánto gasté este mes?"), true);
  assert.equal(isFinanceQuestion("cuanto gaste en comida"), true);
  assert.equal(isFinanceQuestion("dime en qué gasté más"), true);
  assert.equal(isFinanceQuestion("¿cómo voy con mi presupuesto?"), true);
  assert.equal(isFinanceQuestion("analízame los gastos de noviembre"), true);
  assert.equal(isFinanceQuestion("recomiéndame cómo ahorrar"), true);
  assert.equal(isFinanceQuestion("en que se me fue la plata"), true);
});

test("no confunde movimientos normales con preguntas", () => {
  assert.equal(isFinanceQuestion("café 3.500 nequi"), false);
  assert.equal(isFinanceQuestion("pagué arriendo 1.200.000 ayer débito"), false);
  assert.equal(isFinanceQuestion("recibí nómina 4.200.000"), false);
  assert.equal(isFinanceQuestion("transferí 50.000 de efectivo a nequi"), false);
  assert.equal(isFinanceQuestion("taxi 18k hoy"), false);
});
