import assert from "node:assert/strict";
import { test } from "node:test";
import { launchFixtureBrowser } from "../../dist/worker/fixture-browser.js";
import { captureDiscoveryState } from "../../dist/worker/discovery-binding.js";
import { executeFixtureTransition } from "../../dist/worker/fixture-transition.js";

test("valid fixture click records the observed source, destination and change", { timeout: 20_000 }, async (context) => {
  const session = await launchFixtureBrowser();
  context.after(() => session.close());
  const source = await captureDiscoveryState(session.page);
  context.after(() => source.dispose());
  const control = source.controls.find(({ label }) => label === "Open workspace");
  const result = await executeFixtureTransition(session.page, source, { type: "click", stateId: source.stateId, controlId: control.id });
  assert.equal(result.ok, true);
  context.after(() => result.state.dispose());
  assert.ok(result.edge.id);
  assert.ok(result.edge.evidenceId);
  assert.equal(result.edge.source.stateId, source.stateId);
  assert.equal(result.edge.source.path, "/");
  assert.equal(result.edge.destination.stateId, result.state.stateId);
  assert.equal(result.edge.destination.path, "/workspace");
  assert.equal(new URL(session.page.url()).pathname, "/workspace");
  assert.deepEqual(result.edge.action, { type: "click", controlId: control.id });
  assert.equal(result.edge.change.urlChanged, true);
  assert.equal(result.edge.change.controlsChanged, true);
  assert.ok(result.edge.destination.controls.some(({ label }) => label === "View summary"));
});

test("stale or modified controls never dispatch a transition", { timeout: 20_000 }, async (context) => {
  const session = await launchFixtureBrowser();
  context.after(() => session.close());
  const state = await captureDiscoveryState(session.page);
  context.after(() => state.dispose());
  const decision = { type: "click", stateId: state.stateId, controlId: state.controls[0].id };
  assert.equal((await executeFixtureTransition(session.page, state, { ...decision, stateId: "stale" })).ok, false);
  assert.equal((await executeFixtureTransition(session.page, state, { ...decision, controlId: "unknown" })).ok, false);
  await session.page.locator("a").evaluate((link) => link.setAttribute("href", "/summary"));
  assert.equal((await executeFixtureTransition(session.page, state, decision)).ok, false);
  assert.equal(new URL(session.page.url()).pathname, "/");
});
