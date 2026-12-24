import assert from "node:assert/strict";
import { test } from "node:test";
import { hashPassword, normalizeEmail, verifyPassword } from "../src/lib/web-auth";

test("hashPassword y verifyPassword validan la contraseña sin guardarla en claro", async () => {
  const hash = await hashPassword("clave-segura-123");
  assert.match(hash, /^scrypt:[0-9a-f]{32}:[0-9a-f]{128}$/);
  assert.equal(await verifyPassword("clave-segura-123", hash), true);
  assert.equal(await verifyPassword("otra-clave", hash), false);
  assert.equal(await verifyPassword("clave-segura-123", "formato-invalido"), false);
});

test("normalizeEmail quita espacios y pasa a minúsculas", () => {
  assert.equal(normalizeEmail("  Mi.Correo@Ejemplo.COM "), "mi.correo@ejemplo.com");
});
