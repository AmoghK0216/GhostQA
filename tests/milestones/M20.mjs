import assert from "node:assert/strict";
import { test } from "node:test";
import { launchFixtureBrowser } from "../../dist/worker/fixture-browser.js";
import { observeFixtureResources } from "../../dist/worker/fixture-resources.js";

for (const scenario of [
  { name: "healthy", asset: "/asset-ok.svg", status: 200, failed: false },
  { name: "failing", asset: "/asset-missing.svg", status: 404, failed: true },
]) {
  test(`${scenario.name} resource is passively measured and attributed`, { timeout: 20_000 }, async (t) => {
    const session = await launchFixtureBrowser("resource-outcomes");
    t.after(() => session.close());
    const requests = [];
    session.page.on("request", (request) => requests.push(new URL(request.url()).pathname));
    const observer = observeFixtureResources(session.page, "page-1");
    t.after(() => observer.dispose());
    await observer.withAction("open-page", async () => {
      const response = session.page.waitForResponse((item) => new URL(item.url()).pathname === scenario.asset);
      await session.page.getByRole("link", { name: scenario.name }).click();
      await response;
      await session.page.waitForLoadState("load");
    });
    const asset = observer.observations().filter((item) => item.resourcePath === scenario.asset);
    assert.equal(asset.length, 1);
    assert.equal(asset[0].pageId, "page-1");
    assert.equal(asset[0].pagePath, `/${scenario.name}`);
    assert.equal(asset[0].actionWindowId, "open-page");
    assert.equal(asset[0].status, scenario.status);
    assert.equal(asset[0].failed, scenario.failed);
    assert.ok(Number.isFinite(asset[0].durationMs) && asset[0].durationMs >= 0);
    assert.deepEqual(requests, [`/${scenario.name}`, scenario.asset]);
  });
}
