import { createServer } from "node:http";

/** Synthetic console signals used only by the fixture diagnostics check. */
export function createConsoleFixture() {
  return createServer((request, response) => {
    response.setHeader("X-GhostQA-Fixture-Version", "1");
    response.setHeader("Cache-Control", "no-store");
    if (request.method !== "GET" || (request.url !== "/" && request.url !== "/console")) {
      response.writeHead(404).end();
      return;
    }
    const body = request.url === "/" ? '<a href="/console">Open console demo</a>' : `<button id="error" onclick="console.error('Synthetic console error')">Emit error</button>
      <button id="long-error" onclick="console.error('x'.repeat(600))">Emit long error</button>
      <button id="log" onclick="console.log('Synthetic log')">Emit log</button>
      <button id="schedule-error" onclick="window.pendingError = () => console.error('Delayed synthetic error')">Schedule error</button>
      <button id="release-error" onclick="window.pendingError?.()">Release error</button>`;
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    response.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Console fixture</title></head><body><main>${body}</main></body></html>`);
  });
}
