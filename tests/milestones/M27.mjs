import assert from "node:assert/strict";
import { test } from "node:test";
import { launchFixtureBrowser } from "../../dist/worker/fixture-browser.js";
import { runFixtureDiscovery } from "../../dist/worker/discovery-loop.js";

const clickFirst = ({ stateId, controls }) => ({ type: "click", stateId, controlId: controls[0].id });

test("action quota admits one click and stops before a second valid click", { timeout: 20_000 }, async (t) => {
  const session = await launchFixtureBrowser();
  t.after(() => session.close());
  let calls = 0;
  const result = await runFixtureDiscovery(session.page, async (observation) => { calls++; return clickFirst(observation); }, { maxActions: 1 });
  assert.equal(result.stopReason, "action-quota");
  assert.equal(result.actions, 1);
  assert.equal(result.edges.length, 1);
  assert.equal(result.edges[0].destination.path, "/workspace");
  assert.equal(new URL(session.page.url()).pathname, "/workspace");
  assert.equal(calls, 2);
});

test("terminal and invalid decisions do not consume actions", { timeout: 20_000 }, async (t) => {
  const session = await launchFixtureBrowser();
  t.after(() => session.close());
  const terminal = await runFixtureDiscovery(session.page, async ({ stateId }) => ({ type: "terminal", stateId, message: "Done" }), { maxActions: 1 });
  assert.equal(terminal.stopReason, "terminal");
  assert.equal(terminal.actions, 0);
  const invalid = await runFixtureDiscovery(session.page, async ({ stateId }) => ({ type: "click", stateId, controlId: "missing" }), { maxActions: 1 });
  assert.equal(invalid.stopReason, "unknown-control");
  assert.equal(invalid.actions, 0);
  assert.equal(invalid.edges.length, 0);
  for (const maxActions of [-1, 1.5, 9]) await assert.rejects(runFixtureDiscovery(session.page, async () => null, { maxActions }), RangeError);
});
