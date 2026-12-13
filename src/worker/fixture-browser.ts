import { once } from "node:events";
import type { Server } from "node:http";
import type { Browser, BrowserContext, Page } from "playwright";
import { observeFixtureControls, resolveFixtureControl } from "./fixture-observation.js";
import { createNavigationHome } from "../fixtures/navigation-home.js";
import { createAssertionFixture } from "../fixtures/assertion.js";
import { createOverflowFixture } from "../fixtures/overflow.js";
import { createConsoleFixture } from "../fixtures/console.js";
import { createResourceFixture } from "../fixtures/resources.js";

const fixturePages = new WeakMap<Page, string>();

export function isFixturePage(page: Page): boolean {
  return fixturePages.get(page) === new URL(page.url()).origin;
}

export interface FixtureBrowser {
  readonly page: Page;
  readonly origin: string;
  observeControls(): ReturnType<typeof observeFixtureControls>;
  resolveControl(id: string): ReturnType<typeof resolveFixtureControl>;
  close(): Promise<void>;
}

function closeFixture(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
}

export async function launchFixtureBrowser(kind: "navigation-home" | "assertion" | "overflow-healthy" | "overflow-defective" | "console-error" | "resource-outcomes" = "navigation-home", variant: "healthy" | "defective" | "browser-abort" = "healthy"): Promise<FixtureBrowser> {
  const fixture = kind === "assertion" ? createAssertionFixture(variant) : kind === "overflow-healthy" ? createOverflowFixture("healthy") : kind === "overflow-defective" ? createOverflowFixture("defective") : kind === "console-error" ? createConsoleFixture() : kind === "resource-outcomes" ? createResourceFixture() : createNavigationHome();
  const ready = once(fixture, "listening");
  fixture.listen(0, "127.0.0.1");

  let browser: Browser | undefined;
  let context: BrowserContext | undefined;
  let closing: Promise<void> | undefined;
  const close = () => {
    closing ??= (async () => {
      try {
        await context?.close();
      } finally {
        try {
          await browser?.close();
        } finally {
          await closeFixture(fixture);
        }
      }
    })();
    return closing;
  };

  try {
    await ready;
    const address = fixture.address();
    if (!address || typeof address === "string") {
      throw new Error("GhostQA fixture did not open a loopback listener.");
    }
    const origin = `http://127.0.0.1:${address.port}`;

    process.env.PLAYWRIGHT_BROWSERS_PATH ??= "0";
    const { chromium } = await import("playwright");
    try {
      browser = await chromium.launch();
    } catch (error) {
      if (error instanceof Error && error.message.includes("Executable doesn't exist")) {
        throw new Error("Run npm run setup to install the pinned Chromium browser.", { cause: error });
      }
      throw error;
    }
    context = await browser.newContext({ serviceWorkers: "block" });
    await context.route("**/*", (route) => {
      if (new URL(route.request().url()).origin === origin) {
        return route.continue();
      }
      return route.abort("blockedbyclient");
    });
    const page = await context.newPage();
    await page.goto(kind === "assertion" ? `${origin}/start` : origin);
    fixturePages.set(page, origin);
    return { page, origin, observeControls: () => observeFixtureControls(page), resolveControl: (id) => resolveFixtureControl(page, id), close };
  } catch (error) {
    await Promise.allSettled([close()]);
    throw error;
  }
}
