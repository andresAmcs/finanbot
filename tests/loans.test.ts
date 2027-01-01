import assert from "node:assert/strict";
import test from "node:test";
import {
  annualToMonthly,
  calculateLoan,
  monthlyToAnnual,
  recalculateAfterExtra,
  addMonthsClamped,
} from "../src/lib/loans/math";

test("convierte tasa efectiva anual a mensual y viceversa", () => {
  const monthly = annualToMonthly(18);
  assert.ok(Math.abs(monthly - 0.01388843) < 1e-6);
  assert.ok(Math.abs(monthlyToAnnual(monthly) - 18) < 1e-6);
});

test("calcula cuota con tasa 0% (2.000.000 en 8 meses = 250.000)", () => {
  const r = calculateLoan({ mode: "payment", principal: 2_000_000, ratePct: 0, rateType: "EA", termMonths: 8 });
  assert.equal(r.payment, 250_000);
  assert.equal(r.finalPayment, 250_000);
  assert.equal(r.totalPaid, 2_000_000);
  assert.equal(r.totalInterest, 0);
  assert.equal(r.schedule.length, 8);
  assert.equal(r.schedule[7].endingBalance, 0);
});

test("calcula cuota con interés EA y totales", () => {
  const r = calculateLoan({ mode: "payment", principal: 2_000_000, ratePct: 18, rateType: "EA", termMonths: 8 });
  assert.ok(Math.abs(r.payment - 265_875.86) < 1);
  assert.ok(Math.abs(r.totalPaid - 2_127_006.85) < 2);
  assert.ok(Math.abs(r.totalInterest - 127_006.85) < 2);
  assert.equal(r.schedule[7].endingBalance, 0);
});

test("calcula capital, plazo y tasa con los otros tres datos", () => {
  const byPayment = calculateLoan({ mode: "principal", payment: 265_875.86, ratePct: 18, rateType: "EA", termMonths: 8 });
  assert.ok(Math.abs(byPayment.principal - 2_000_000) < 1);

  const byTerm = calculateLoan({ mode: "term", principal: 2_000_000, payment: 250_000, ratePct: 0, rateType: "monthly" });
  assert.equal(byTerm.termMonths, 8);

  const byRate = calculateLoan({ mode: "rate", principal: 2_000_000, payment: 265_875.86, termMonths: 8, rateType: "EA" });
  assert.ok(Math.abs(byRate.ratePct - 18) < 0.01);

  const byRate0 = calculateLoan({ mode: "rate", principal: 2_000_000, payment: 250_000, termMonths: 8, rateType: "monthly" });
  assert.equal(byRate0.ratePct, 0);
});

test("rechaza datos inválidos del simulador", () => {
  assert.throws(() => calculateLoan({ mode: "term", principal: 2_000_000, payment: 10_000, ratePct: 2, rateType: "monthly" }));
  assert.throws(() => calculateLoan({ mode: "rate", principal: 2_000_000, payment: 200_000, termMonths: 8, rateType: "EA" }));
});

test("abono extra recalcula manteniendo cuota (reduce plazo) o manteniendo plazo (reduce cuota)", () => {
  const base = calculateLoan({ mode: "payment", principal: 2_000_000, ratePct: 18, rateType: "EA", termMonths: 8 });
  const extra = 400_000;
  const balance = 2_000_000 - extra;

  const reduceTerm = recalculateAfterExtra({
    balance,
    monthlyRate: base.monthlyRate,
    remainingPeriods: 8,
    currentPayment: base.payment,
    strategy: "term",
  });
  assert.ok(reduceTerm.termMonths < 8);
  assert.equal(reduceTerm.payment, base.payment);
  assert.equal(reduceTerm.schedule[reduceTerm.schedule.length - 1].endingBalance, 0);

  const reducePayment = recalculateAfterExtra({
    balance,
    monthlyRate: base.monthlyRate,
    remainingPeriods: 8,
    currentPayment: base.payment,
    strategy: "payment",
  });
  assert.equal(reducePayment.termMonths, 8);
  assert.ok(reducePayment.payment < base.payment);
  assert.equal(reducePayment.schedule[7].endingBalance, 0);
});

test("addMonthsClamped suma meses ajustando fin de mes", () => {
  assert.equal(addMonthsClamped("2027-01-31", 1), "2027-02-28");
  assert.equal(addMonthsClamped("2027-01-15", 12), "2028-01-15");
});
