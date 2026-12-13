import assert from "node:assert/strict";
import { test } from "node:test";
import { launchFixtureBrowser } from "../../dist/worker/fixture-browser.js";
import { captureDiscoveryState, bindDiscoveryDecision } from "../../dist/worker/discovery-binding.js";

test("only valid decisions for the current observed state bind", { timeout: 20_000 }, async (context) => {
  const session = await launchFixtureBrowser();
  context.after(() => session.close());
  const state = await captureDiscoveryState(session.page);
  context.after(() => state.dispose());
  const control = state.controls.find(({ label }) => label === "Open workspace");
  assert.ok(control);
  const decision = { type: "click", stateId: state.stateId, controlId: control.id };
  const result = await bindDiscoveryDecision(state, decision);
  assert.equal(result.ok, true);
  assert.equal(result.action.type, "click");
  const target = await result.action.resolveTarget();
  assert.ok(target);
  assert.equal((await target.textContent()).trim(), "Open workspace");
  assert.equal((await bindDiscoveryDecision(state, { ...decision, stateId: "stale-state" })).ok, false);
  assert.equal((await bindDiscoveryDecision(state, { ...decision, controlId: "unknown-id" })).ok, false);
  assert.equal((await bindDiscoveryDecision(state, { ...decision, type: "javascript" })).ok, false);
  const terminal = await bindDiscoveryDecision(state, { type: "terminal", stateId: state.stateId, message: "Done" });
  assert.equal(terminal.ok, true);
  assert.equal(terminal.action.message, "Done");
  assert.equal(new URL(session.page.url()).pathname, "/");
});

test("DOM replacement cannot retarget a bound control", { timeout: 20_000 }, async (context) => {
  const session = await launchFixtureBrowser();
  context.after(() => session.close());
  const state = await captureDiscoveryState(session.page);
  context.after(() => state.dispose());
  const control = state.controls.find(({ label }) => label === "Open workspace");
  const decision = { type: "click", stateId: state.stateId, controlId: control.id };
  const bound = await bindDiscoveryDecision(state, decision);
  assert.equal(bound.ok, true);
  await session.page.evaluate(() => {
    const original = document.querySelector("a");
    original.replaceWith(original.cloneNode(true));
  });
  assert.equal(await bound.action.resolveTarget(), null);
  assert.equal((await bindDiscoveryDecision(state, decision)).ok, false);
});

test("same-document route changes invalidate the captured state", { timeout: 20_000 }, async (context) => {
  const session = await launchFixtureBrowser();
  context.after(() => session.close());
  const state = await captureDiscoveryState(session.page);
  context.after(() => state.dispose());
  const decision = { type: "click", stateId: state.stateId, controlId: state.controls[0].id };
  const bound = await bindDiscoveryDecision(state, decision);
  assert.equal(bound.ok, true);
  await session.page.evaluate(() => history.pushState({}, "", "/workspace"));
  assert.equal(await bound.action.resolveTarget(), null);
  assert.equal((await bindDiscoveryDecision(state, decision)).ok, false);
});

test("changing a captured link destination invalidates the bound target", { timeout: 20_000 }, async (context) => {
  const session = await launchFixtureBrowser();
  context.after(() => session.close());
  const state = await captureDiscoveryState(session.page);
  context.after(() => state.dispose());
  const decision = { type: "click", stateId: state.stateId, controlId: state.controls[0].id };
  const bound = await bindDiscoveryDecision(state, decision);
  assert.equal(bound.ok, true);
  await session.page.locator("a").evaluate((link) => link.setAttribute("href", "/summary"));
  assert.equal(await bound.action.resolveTarget(), null);
  assert.equal((await bindDiscoveryDecision(state, decision)).ok, false);
});
