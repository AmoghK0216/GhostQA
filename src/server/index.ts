import { createServer } from "node:http";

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

const server = createServer((request, response) => {
  if (request.method !== "GET" || request.url !== "/") {
    response.writeHead(404).end();
    return;
  }

  response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  response.end(placeholder);
});

const host = "127.0.0.1";
const configuredPort = process.env.GHOSTQA_PORT ?? "3000";
const requestedPort = Number(configuredPort);
if (!/^\d+$/.test(configuredPort) || requestedPort > 65535) {
  console.error("GHOSTQA_PORT must be an integer from 0 to 65535.");
  process.exit(1);
}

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

server.listen(listenPort, host);
