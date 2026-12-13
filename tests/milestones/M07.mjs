import assert from "node:assert/strict";
import { test } from "node:test";
import { launchFixtureBrowser } from "../../dist/worker/fixture-browser.js";
import { observeFixtureControls, resolveFixtureControl } from "../../dist/worker/fixture-observation.js";

test("initial fixture controls have stable IDs resolving to displayed controls", { timeout: 20_000 }, async (context) => {
  const session = await launchFixtureBrowser();
  context.after(() => session.close());
  const { page } = session;
  const observation = await observeFixtureControls(page);
  assert.deepEqual(observation, await observeFixtureControls(page));
  assert.deepEqual(observation.controls.map(({ role, label }) => ({ role, label })), [
    { role: "link", label: "Open workspace" },
  ]);
  assert.equal(new Set(observation.controls.map(({ id }) => id)).size, observation.controls.length);
  for (const control of observation.controls) {
    const locator = await resolveFixtureControl(page, control.id);
    assert.ok(locator);
    assert.equal(await locator.isVisible(), true);
    assert.equal((await locator.textContent()).trim(), control.label);
  }
  assert.equal(await resolveFixtureControl(page, "control-99999"), null);
  assert.equal(await resolveFixtureControl(page, "control-0junk"), null);
});

test("observation excludes hidden and text-entry data and bounds output", { timeout: 20_000 }, async (context) => {
  const session = await launchFixtureBrowser();
  context.after(() => session.close());
  const { page } = session;
  await page.setContent(`<main>
    <button hidden>hidden-canary</button>
    <input type="password" value="secret-canary">
    <input type="text" value="private-canary">
    <button>${"x".repeat(500)}</button>
    ${Array.from({ length: 100 }, (_, index) => `<button>Control ${index}</button>`).join("")}
  </main>`);
  const observation = await observeFixtureControls(page);
  assert.ok(observation.controls.length > 0 && observation.controls.length <= 50);
  assert.ok(observation.controls.every(({ label }) => label.length > 0 && label.length <= 120));
  assert.doesNotMatch(JSON.stringify(observation), /hidden-canary|secret-canary|private-canary/);
  for (const { id } of [observation.controls[0], observation.controls.at(-1)]) {
    const locator = await resolveFixtureControl(page, id);
    assert.ok(locator);
    assert.equal(await locator.isVisible(), true);
  }
});
