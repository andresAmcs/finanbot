import assert from "node:assert/strict";
import { test } from "node:test";
import { hashLoginCode } from "../src/lib/auth";

test("hashLoginCode es determinista y depende del secreto y del código", () => {
  process.env.APP_SECRET = "secreto-de-prueba";
  const hash = hashLoginCode("123456");
  assert.equal(hash, hashLoginCode("123456"));
  assert.notEqual(hash, hashLoginCode("654321"));
  process.env.APP_SECRET = "otro-secreto";
  assert.notEqual(hash, hashLoginCode("123456"));
});
