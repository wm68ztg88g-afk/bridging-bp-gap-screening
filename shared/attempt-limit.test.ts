import { test } from "node:test";
import assert from "node:assert/strict";
import { AttemptLimiter } from "./attempt-limit";

const MIN = 60000;
const make = () => new AttemptLimiter({ perCaller: 5, overall: 8, windowMs: 15 * MIN });

test("blocks a caller after five wrong tries and unblocks after the window", () => {
  const l = make();
  for (let i = 0; i < 4; i++) l.recordFailure("a", 0);
  assert.equal(l.waitMinutes("a", 0), 0);
  l.recordFailure("a", 0);
  assert.equal(l.waitMinutes("a", 0), 15);
  assert.equal(l.waitMinutes("a", 14 * MIN), 1);
  assert.equal(l.waitMinutes("a", 15 * MIN), 0);
});

test("one caller's wrong tries do not block another", () => {
  const l = make();
  for (let i = 0; i < 5; i++) l.recordFailure("a", 0);
  assert.equal(l.waitMinutes("b", 0), 0);
});

test("guessing from many places hits the overall limit", () => {
  const l = make();
  for (let i = 0; i < 8; i++) l.recordFailure(`caller-${i}`, 0);
  assert.equal(l.waitMinutes("someone-new", 0), 15);
});
