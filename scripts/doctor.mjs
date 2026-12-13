import { diagnoseStorage } from "../dist/storage/doctor.js";

const [directory, ...extra] = process.argv.slice(2);
if (!directory || extra.length) {
  console.error("Usage: npm run doctor -- <existing data directory>");
  process.exitCode = 1;
} else {
  const result = await diagnoseStorage(directory);
  console.log(JSON.stringify(result));
  if (!result.ok) {
    console.error("Storage doctor failed. Use the pinned Node runtime and an existing writable data directory; existing data was not opened.");
    process.exitCode = 1;
  }
}
