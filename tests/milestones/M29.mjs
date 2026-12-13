import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequestQuota } from "../../dist/worker/request-quota.js";

test("in-memory request quota dispatches only the first two synthetic events", () => {
  const dispatched = [];
  const guard = createRequestQuota(2, (event) => dispatched.push(event));
  assert.deepEqual(guard.dispatch("first"), { ok: true });
  assert.deepEqual(guard.dispatch("second"), { ok: true });
  assert.deepEqual(guard.dispatch("third"), { ok: false, reason: "request-quota" });
  assert.deepEqual(dispatched, ["first", "second"]);
  assert.equal(guard.count, 2);
});

test("zero and invalid limits deny dispatch, and thrown dispatches consume quota", () => {
  const dispatched = [];
  const zero = createRequestQuota(0, (event) => dispatched.push(event));
  assert.deepEqual(zero.dispatch("denied"), { ok: false, reason: "request-quota" });
  assert.equal(zero.count, 0);
  assert.deepEqual(dispatched, []);
  for (const limit of [-1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) assert.throws(() => createRequestQuota(limit, () => {}), RangeError);
  const failing = createRequestQuota(1, () => { throw new Error("synthetic dispatch failure"); });
  assert.throws(() => failing.dispatch("first"), /synthetic dispatch failure/);
  assert.equal(failing.count, 1);
  assert.deepEqual(failing.dispatch("second"), { ok: false, reason: "request-quota" });
});
