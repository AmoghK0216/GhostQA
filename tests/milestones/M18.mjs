import assert from "node:assert/strict";
import { test } from "node:test";
import { launchFixtureBrowser } from "../../dist/worker/fixture-browser.js";
import { checkFixtureOverflow } from "../../dist/worker/fixture-overflow.js";

for (const fixture of ["overflow-healthy", "overflow-defective"]) {
  for (const viewport of ["desktop", "mobile"]) {
    test(`${fixture} at ${viewport} reports measured overflow only where seeded`, { timeout: 20_000 }, async (t) => {
      const session = await launchFixtureBrowser(fixture);
      t.after(() => session.close());
      const result = await checkFixtureOverflow(session.page, viewport);
      const expectedOverflow = fixture === "overflow-defective" && viewport === "mobile";
      assert.equal(result.status, "measured");
      assert.equal(result.viewport, viewport);
      assert.equal(result.viewportWidth, viewport === "mobile" ? 375 : 1280);
      assert.equal(result.overflow, expectedOverflow);
      assert.equal(result.documentWidth > result.viewportWidth, expectedOverflow);
      if (expectedOverflow) {
        assert.equal(typeof result.screenshot.id, "string");
        assert.ok(result.screenshot.id.length > 0);
        assert.ok(Buffer.isBuffer(result.screenshot.png));
        assert.deepEqual([...result.screenshot.png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
      } else {
        assert.equal(result.screenshot, null);
      }
    });
  }
}
