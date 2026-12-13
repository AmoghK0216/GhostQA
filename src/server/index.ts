import { createServer } from "node:http";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { openProjectRepository } from "../storage/sqlite-repository.js";
import type { ProjectRepository } from "../storage/repository.js";
import type { TargetScopeInput } from "../scope/target-scope.js";

const placeholder = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>GhostQA</title>
  </head>
  <body>
    <main><h1>GhostQA</h1></main>
  </body>
</html>
`;

const host = "127.0.0.1";
const configuredPort = process.env.GHOSTQA_PORT ?? "3000";
const requestedPort = Number(configuredPort);
if (!/^\d+$/.test(configuredPort) || requestedPort > 65535) {
  console.error("GHOSTQA_PORT must be an integer from 0 to 65535.");
  process.exit(1);
}
const dataDirectory = process.env.GHOSTQA_DATA_DIR ?? join(homedir(), ".ghostqa");
let repository: ProjectRepository | undefined;
function projectRepository(): ProjectRepository {
  if (!repository) {
    if (!dataDirectory.trim()) throw new Error("Invalid data directory.");
    mkdirSync(dataDirectory, { recursive: true });
    repository = openProjectRepository(join(dataDirectory, "projects.sqlite"));
  }
  return repository;
}
const server = createServer(async (request, response) => {
  const address = server.address();
  const origin = address && typeof address !== "string" ? `http://${host}:${address.port}` : "";
  // Guard the new write surface from browser cross-origin requests and DNS rebinding.
  if (request.headers.host !== origin.slice("http://".length)) { response.writeHead(403).end(); return; }
  if (request.method === "GET" && request.url === "/") {
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    response.end(placeholder);
    return;
  }
  const match = request.url?.match(/^\/api\/projects\/([A-Za-z0-9_-]{1,200})$/);
  const createRunMatch = request.url?.match(/^\/api\/projects\/([A-Za-z0-9_-]{1,200})\/runs$/);
  const runMatch = request.url?.match(/^\/api\/runs\/([A-Za-z0-9_-]{1,200})$/);
  if (!(match && (request.method === "GET" || request.method === "PUT")) && !(createRunMatch && request.method === "POST") && !(runMatch && request.method === "GET")) { response.writeHead(404).end(); return; }
  const json = (status: number, value: unknown) => {
    response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    response.end(JSON.stringify(value));
  };
  try {
    if (runMatch && request.method === "GET") {
      const run = projectRepository().getRun(runMatch[1]);
      if (!run) { json(404, { error: "run-not-found" }); return; }
      json(200, run); return;
    }
    if (match && request.method === "GET") {
      const project = projectRepository().getProject(match[1]);
      if (!project) { json(404, { error: "project-not-found" }); return; }
      json(200, project);
      return;
    }
    if (request.headers.origin !== origin || request.headers["content-type"]?.split(";")[0].trim().toLowerCase() !== "application/json") {
      json(403, { error: "write-forbidden" }); return;
    }
    if (createRunMatch) {
      const result = projectRepository().createRun(createRunMatch[1], request.headers["idempotency-key"] as string | undefined);
      json(result.ok ? 201 : result.reason === "project-not-found" ? 404 : result.reason === "creation-key-conflict" ? 409 : 400, result); return;
    }
    if (!match) { response.writeHead(404).end(); return; }
    const chunks: Buffer[] = [];
    let bodyLength = 0;
    for await (const chunk of request) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      bodyLength += bytes.length;
      if (bodyLength > 65536) { json(413, { error: "body-too-large" }); return; }
      chunks.push(bytes);
    }
    let input: TargetScopeInput;
    try { input = JSON.parse(Buffer.concat(chunks, bodyLength).toString("utf8")); } catch { json(400, { error: "invalid-json" }); return; }
    if (!input || typeof input !== "object" || Array.isArray(input)) { json(400, { error: "invalid-json" }); return; }
    const result = projectRepository().saveProject(match[1], { ...input, reservedPorts: [address && typeof address !== "string" ? address.port : requestedPort] });
    json(result.ok ? 200 : 400, result);
  } catch {
    json(500, { error: "storage-unavailable" });
  }
});

server.once("listening", () => {
  const address = server.address();
  if (address && typeof address !== "string") {
    console.log(`GhostQA is listening at http://${host}:${address.port}/`);
  }
});

let listenPort = requestedPort;
server.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code === "EADDRINUSE" && listenPort !== 0) {
    console.error(`Port ${listenPort} is in use. GhostQA is selecting an available local port.`);
    listenPort = 0;
    server.listen(listenPort, host);
    return;
  }
  console.error(`GhostQA could not bind to ${host}:${listenPort}: ${error.message}`);
  process.exitCode = 1;
});
server.on("close", () => repository?.close());
server.listen(listenPort, host);
