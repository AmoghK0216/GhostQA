import { once } from "node:events";
import type { Server } from "node:http";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { createNavigationHome } from "../fixtures/navigation-home.js";

export interface FixtureBrowser {
  readonly page: Page;
  readonly origin: string;
  close(): Promise<void>;
}

function closeFixture(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
}

export async function launchFixtureBrowser(): Promise<FixtureBrowser> {
  const fixture = createNavigationHome();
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

    browser = await chromium.launch();
    context = await browser.newContext({ serviceWorkers: "block" });
    await context.route("**/*", (route) => {
      if (new URL(route.request().url()).origin === origin) {
        return route.continue();
      }
      return route.abort("blockedbyclient");
    });
    const page = await context.newPage();
    await page.goto(origin);
    return { page, origin, close };
  } catch (error) {
    await Promise.allSettled([close()]);
    throw error;
  }
}
