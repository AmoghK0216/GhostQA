import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { abortFixtureBrowser } from "../../dist/fixtures/assertion.js";

const entry = fileURLToPath(new URL("../../dist/fixtures/index.js", import.meta.url));

async function startFixture(context, name) {
  const server = spawn(process.execPath, [entry, name], { stdio: ["ignore", "pipe", "inherit"] });
  const exited = once(server, "exit");
  const output = createInterface({ input: server.stdout });
  context.after(async () => {
    output.close();
    server.kill();
    await exited;
  });
  const [line] = await Promise.race([
    once(output, "line"),
    exited.then(([code]) => assert.fail(`Fixture ${name} exited before startup (code ${code}).`)),
  ]);
  const [banner, address] = line.split(" is listening at ");
  assert.equal(banner, `GhostQA fixture ${name}`);
  assert.match(address, /^http:\/\/127\.0\.0\.1:\d+\/$/);
  return (path, method = "GET") => fetch(new URL(path, address), { method, signal: context.signal });
}

const observed = (count) => `<output id="confirmed-items">${count}</output>`;

test("healthy and defective fixtures differ only in the confirmed-item count", { timeout: 10_000 }, async (context) => {
  const healthy = await startFixture(context, "assertion-healthy");
  const defective = await startFixture(context, "assertion-defective");
  const states = [];
  for (const [request, count] of [[healthy, 2], [defective, 1]]) {
    const initial = await request("/");
    assert.equal(initial.status, 200);
    const initialPage = await initial.text();
    assert.ok(initialPage.includes(observed(0)));

    const confirmed = await request("/confirm", "POST");
    assert.equal(confirmed.status, 200);
    const confirmedPage = await confirmed.text();
    assert.ok(confirmedPage.includes(observed(count)));
    assert.equal(await (await request("/")).text(), confirmedPage);
    assert.equal((await request("/reset", "POST")).status, 204);
    assert.equal(await (await request("/")).text(), initialPage);
    states.push({ initialPage, confirmedPage: confirmedPage.replace(observed(count), observed("?")) });
  }
  assert.deepEqual(states[0], states[1]);
});

test("the browser abort fixture reports its reason and remains resettable", { timeout: 10_000 }, async (context) => {
  await assert.rejects(async () => abortFixtureBrowser(), {
    code: "FIXTURE_BROWSER_ABORT",
    message: /^Synthetic browser interruption\.?$/,
  });

  const request = await startFixture(context, "browser-abort");
  const initial = await request("/");
  assert.equal(initial.status, 200);
  const initialPage = await initial.text();
  assert.ok(initialPage.includes(observed(0)));
  await assert.rejects(() => request("/confirm", "POST"), (error) => error.cause?.code === "UND_ERR_SOCKET");
  assert.equal((await request("/reset", "POST")).status, 204);
  assert.equal(await (await request("/")).text(), initialPage);
});
