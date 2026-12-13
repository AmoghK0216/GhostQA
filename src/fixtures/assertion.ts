import { createServer } from "node:http";

class FixtureBrowserAbort extends Error {
  readonly code = "FIXTURE_BROWSER_ABORT";

  constructor() {
    super("Synthetic browser interruption.");
  }
}

export function abortFixtureBrowser(): never {
  throw new FixtureBrowserAbort();
}

export function createAssertionFixture(variant: "healthy" | "defective" | "browser-abort") {
  let confirmedItems = 0;

  return createServer((request, response) => {
    response.setHeader("X-GhostQA-Fixture-Version", "1");
    response.setHeader("Cache-Control", "no-store");

    if (request.method === "POST" && request.url === "/reset") {
      confirmedItems = 0;
      response.writeHead(204).end();
      return;
    }

    if (request.method === "GET" && request.url === "/start") {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end('<!doctype html><html><body><main><a href="/assertion">Open item confirmation</a></main></body></html>');
      return;
    }
    if (request.method === "POST" && request.url === "/confirm") {
      if (variant === "browser-abort") {
        response.destroy(new FixtureBrowserAbort());
        return;
      }
      confirmedItems = variant === "healthy" ? 2 : 1;
    } else if (request.method !== "GET" || (request.url !== "/" && request.url !== "/assertion")) {
      response.writeHead(404).end();
      return;
    }

    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    response.end(`<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>Item confirmation</title></head>
  <body>
    <main>
      <h1>Item confirmation</h1>
      <p>Confirmed items: <output id="confirmed-items">${confirmedItems}</output></p>
      <form method="post" action="/confirm"><button>Confirm items</button></form>
    </main>
  </body>
</html>
`);
  });
}
