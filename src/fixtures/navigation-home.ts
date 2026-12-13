import { createServer, type ServerResponse } from "node:http";

function sendPage(response: ServerResponse, heading: string, content: string): void {
  response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  response.end(`<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>${heading}</title></head>
  <body><main><h1>${heading}</h1>${content}</main></body>
</html>
`);
}

export function createNavigationHome() {
  const progressLabels = { initial: "Not started", workspace: "In progress", summary: "Complete" };
  let stage: "initial" | "workspace" | "summary" = "initial";

  return createServer((request, response) => {
    response.setHeader("X-GhostQA-Fixture-Version", "1");
    response.setHeader("Cache-Control", "no-store");

    if (request.method === "POST" && request.url === "/reset") {
      stage = "initial";
      response.writeHead(204).end();
      return;
    }

    if (request.method !== "GET") {
      response.writeHead(404).end();
      return;
    }

    switch (request.url) {
      case "/": {
        const progress = progressLabels[stage];
        sendPage(response, "Navigation demo", `<p>${progress}</p><a href="/workspace">Open workspace</a>`);
        return;
      }
      case "/workspace":
        if (stage === "initial") {
          stage = "workspace";
        }
        sendPage(response, "Workspace", '<a href="/summary">View summary</a>');
        return;
      case "/summary":
        if (stage === "initial") {
          response.writeHead(409, { "Content-Type": "text/plain; charset=utf-8" });
          response.end("Open the workspace first.");
          return;
        }
        stage = "summary";
        sendPage(response, "Summary", "<p>Workspace reviewed.</p>");
        return;
      default:
        response.writeHead(404).end();
    }
  });
}
