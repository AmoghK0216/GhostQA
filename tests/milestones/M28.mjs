import assert from "node:assert/strict";
import { test } from "node:test";
import { launchFixtureBrowser } from "../../dist/worker/fixture-browser.js";
import { runFixtureDiscovery } from "../../dist/worker/discovery-loop.js";

const clickFirst = ({ stateId, controls }) => ({ type: "click", stateId, controlId: controls[0].id });

test("deadline at the exact boundary prevents the next action without changing its count", { timeout: 20_000 }, async (t) => {
  const session = await launchFixtureBrowser();
  t.after(() => session.close());
  let now = 100;
  let calls = 0;
  const result = await runFixtureDiscovery(session.page, async (observation) => {
    calls++;
    if (calls === 2) now = 150;
    return clickFirst(observation);
  }, { clock: () => now, maxElapsedMs: 50, maxActions: 8 });
  assert.equal(result.stopReason, "deadline");
  assert.equal(result.actions, 1);
  assert.equal(result.edges.length, 1);
  assert.equal(calls, 2);
  assert.equal(new URL(session.page.url()).pathname, "/workspace");
});

test("zero deadline blocks planner and invalid duration is rejected", { timeout: 20_000 }, async (t) => {
  const session = await launchFixtureBrowser();
  t.after(() => session.close());
  let calls = 0;
  const result = await runFixtureDiscovery(session.page, async () => { calls++; }, { clock: () => 10, maxElapsedMs: 0 });
  assert.equal(result.stopReason, "deadline");
  assert.equal(result.actions, 0);
  assert.equal(result.decisions, 0);
  assert.equal(calls, 0);
  for (const maxElapsedMs of [-1, Infinity, NaN]) await assert.rejects(runFixtureDiscovery(session.page, async () => null, { maxElapsedMs }), RangeError);
});

test("deadline aborts a delayed planner promptly and retains completed evidence", { timeout: 20_000 }, async (t) => {
  const session = await launchFixtureBrowser();
  t.after(() => session.close());
  let calls = 0;
  let aborted = false;
  const started = performance.now();
  const result = await runFixtureDiscovery(session.page, async (observation, signal) => {
    if (++calls === 1) return clickFirst(observation);
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(clickFirst(observation)), 3000);
      signal.addEventListener("abort", () => { aborted = true; clearTimeout(timer); resolve(clickFirst(observation)); }, { once: true });
    });
  }, { maxElapsedMs: 500 });
  const elapsed = performance.now() - started;
  assert.equal(result.stopReason, "deadline");
  assert.ok(elapsed < 2000, `deadline returned after ${elapsed} ms`);
  assert.equal(aborted, true);
  assert.equal(calls, 2);
  assert.equal(result.actions, 1);
  assert.equal(result.edges.length, 1);
  assert.equal(result.evidence.length, 1);
  assert.equal(new URL(session.page.url()).pathname, "/workspace");
});

test("explicit cancellation takes precedence at the deadline boundary", { timeout: 20_000 }, async (t) => {
  const session = await launchFixtureBrowser();
  t.after(() => session.close());
  let now = 0;
  const controller = new AbortController();
  const result = await runFixtureDiscovery(session.page, async (observation) => {
    now = 50;
    controller.abort();
    return clickFirst(observation);
  }, { clock: () => now, maxElapsedMs: 50, signal: controller.signal });
  assert.equal(result.stopReason, "cancelled");
  assert.equal(result.actions, 0);
  assert.equal(result.edges.length, 0);
});
