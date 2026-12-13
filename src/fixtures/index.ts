import { createNavigationHome } from "./navigation-home.js";

const [name, ...extra] = process.argv.slice(2);
if (name !== "navigation-home" || extra.length > 0) {
  console.error("Usage: npm run fixture -- navigation-home");
  process.exit(1);
}

const host = "127.0.0.1";
const server = createNavigationHome();
server.listen(0, host, () => {
  const address = server.address();
  if (address && typeof address !== "string") {
    console.log(`GhostQA fixture ${name} is listening at http://${host}:${address.port}/`);
  }
});
