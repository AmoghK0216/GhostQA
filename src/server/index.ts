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

const host = "localhost";
const port = 3000;
server.listen(port, host, () => {
  console.log(`GhostQA is listening at http://${host}:${port}/`);
});
