import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { launchFixtureBrowser } from "../../dist/worker/fixture-browser.js";

test("a bundled Chromium session renders the fixture and tears down its resources", { timeout: 20_000 }, async (context) => {
  let offOriginRequests = 0;
  const canary = createServer((_request, response) => {
    offOriginRequests += 1;
    response.end();
  });
  canary.listen(0, "127.0.0.1");
  await once(canary, "listening");
  context.after(() => new Promise((resolve, reject) => {
    canary.close((error) => error ? reject(error) : resolve());
  }));

  const session = await launchFixtureBrowser();
  const { page, origin } = session;
  let closed = false;
  context.after(async () => {
    if (!closed) {
      await session.close();
    }
  });

  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+\/?$/);
  assert.equal(await page.getByRole("heading", { name: "Navigation demo" }).textContent(), "Navigation demo");
  const browser = page.context().browser();
  assert.ok(browser?.isConnected());
  const escaped = `http://127.0.0.1:${canary.address().port}/`;
  await assert.rejects(() => page.goto(escaped), /ERR_(?:ABORTED|BLOCKED_BY_CLIENT|FAILED)/);
  assert.equal(offOriginRequests, 0);
  assert.equal(new URL(page.url()).origin, new URL(origin).origin);

  await session.close();
  closed = true;
  assert.ok(page.isClosed());
  assert.equal(browser.isConnected(), false);
  await assert.rejects(() => fetch(origin, { signal: context.signal }));
});
