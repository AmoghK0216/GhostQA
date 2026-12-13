import { createServer } from "node:http";

/** Passive diagnostics fixture with a healthy asset and a missing asset. */
export function createResourceFixture() {
  return createServer((request, response) => {
    response.setHeader("X-GhostQA-Fixture-Version", "1");
    response.setHeader("Cache-Control", "no-store");
    if (request.method !== "GET") { response.writeHead(404).end(); return; }
    if (request.url === "/asset-ok.svg") {
      response.writeHead(200, { "Content-Type": "image/svg+xml" }).end('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"></svg>');
      return;
    }
    if (request.url !== "/" && request.url !== "/healthy" && request.url !== "/failing") { response.writeHead(404).end(); return; }
    const body = request.url === "/" ? '<a href="/healthy">Healthy resources</a><a href="/failing">Failing resources</a>' :
      `<img alt="Synthetic asset" src="${request.url === "/healthy" ? "/asset-ok.svg" : "/asset-missing.svg"}">`;
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Resource fixture</title></head><body><main>${body}</main></body></html>`);
  });
}
