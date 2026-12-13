import { createAssertionFixture } from "./assertion.js";
import { createNavigationHome } from "./navigation-home.js";
import { createOverflowFixture } from "./overflow.js";
import { createConsoleFixture } from "./console.js";
import { createResourceFixture } from "./resources.js";

const fixtures = new Map([
  ["navigation-home", createNavigationHome],
  ["assertion-healthy", () => createAssertionFixture("healthy")],
  ["assertion-defective", () => createAssertionFixture("defective")],
  ["browser-abort", () => createAssertionFixture("browser-abort")],
  ["overflow-healthy", () => createOverflowFixture("healthy")],
  ["overflow-defective", () => createOverflowFixture("defective")],
  ["console-error", createConsoleFixture],
  ["resource-outcomes", createResourceFixture],
]);

const [name, ...extra] = process.argv.slice(2);
const createFixture = fixtures.get(name);
if (!createFixture || extra.length > 0) {
  console.error(`Usage: npm run fixture -- <${[...fixtures.keys()].join(" | ")}>`);
  process.exit(1);
}

const host = "127.0.0.1";
const server = createFixture();
server.listen(0, host, () => {
  const address = server.address();
  if (address && typeof address !== "string") {
    console.log(`GhostQA fixture ${name} is listening at http://${host}:${address.port}/`);
  }
});
