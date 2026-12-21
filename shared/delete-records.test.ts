import { test } from "node:test";
import assert from "node:assert/strict";
import { deleteOneSchema, deleteManySchema } from "./schema";

test("deleting one record needs the exact word", () => {
  assert.equal(deleteOneSchema.safeParse({ confirm: "DELETE" }).success, true);
  assert.equal(deleteOneSchema.safeParse({ confirm: "delete" }).success, false);
  assert.equal(deleteOneSchema.safeParse({}).success, false);
});

test("bulk deletion needs the words for that choice and a password", () => {
  const ok = (v: unknown) => deleteManySchema.safeParse(v).success;
  assert.equal(ok({ scope: "tests", confirm: "DELETE TESTS", password: "x" }), true);
  assert.equal(ok({ scope: "everything", confirm: "DELETE EVERYTHING", password: "x" }), true);
  assert.equal(ok({ scope: "everything", confirm: "DELETE TESTS", password: "x" }), false);
  assert.equal(ok({ scope: "everything", confirm: "DELETE EVERYTHING", password: "" }), false);
  assert.equal(ok({ scope: "all", confirm: "DELETE EVERYTHING", password: "x" }), false);
});
