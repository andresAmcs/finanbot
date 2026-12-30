import assert from "node:assert/strict";
import { test } from "node:test";
import { isTimeReached } from "../src/lib/jobs/run";

test("isTimeReached recolecta avisos en la primera pasada posterior a la hora configurada", () => {
  assert.equal(isTimeReached("20:00", "20:00"), true);
  assert.equal(isTimeReached("20:05", "20:00"), true);
  assert.equal(isTimeReached("20:15", "20:00"), true);
  assert.equal(isTimeReached("23:59", "20:00"), true);
  assert.equal(isTimeReached("19:59", "20:00"), false);
  assert.equal(isTimeReached("19:45", "20:00"), false);
  assert.equal(isTimeReached("20:00", "20:05"), false);
});

test("isTimeReached maneja horas inválidas sin disparar avisos", () => {
  assert.equal(isTimeReached("20:00", ""), false);
  assert.equal(isTimeReached("", "20:00"), false);
  assert.equal(isTimeReached("aa:bb", "20:00"), false);
});
