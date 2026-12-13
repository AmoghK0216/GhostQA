import { createServer } from "node:http";

/** A synthetic layout that overflows only on mobile when defective. */
export function createOverflowFixture(variant: "healthy" | "defective") {
  return createServer((request, response) => {
    response.setHeader("X-GhostQA-Fixture-Version", "1");
    response.setHeader("Cache-Control", "no-store");
    if (request.method !== "GET" || request.url !== "/") {
      response.writeHead(404).end();
      return;
    }
    const panelWidth = variant === "healthy" ? "width: min(100%, 600px);" : "width: 600px;";
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    response.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Layout fixture</title><style>html, body { margin: 0; } .panel { ${panelWidth} height: 180px; background: #c8e0f4; }</style></head><body><main><h1>Layout fixture</h1><div class="panel">Synthetic content</div></main></body></html>`);
  });
}
