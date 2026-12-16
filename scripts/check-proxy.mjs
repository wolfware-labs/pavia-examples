import console from "node:console";
import { join } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { listApps } from "./apps.mjs";

const root = join(import.meta.dirname, "..");
const shared = "shared/web/testing/vite-config.mjs";
const errors = [];
process.env.PAVIA_SERVER = "ws://127.0.0.1:1";

try {
  const { refuseForeignOrigin } = await import(pathToFileURL(join(root, shared)));
  if (typeof refuseForeignOrigin !== "function") throw new Error(`${shared}: missing refuseForeignOrigin`);
  for (const app of listApps(root)) {
    const file = `${app}/web/vite.config.mjs`;
    try {
      const { default: config } = await import(pathToFileURL(join(root, file)));
      const resolved = await (typeof config === "function" ? config({ command: "serve", mode: "development" }) : config);
      const bypass = resolved?.server?.proxy?.["/rt"]?.bypass;
      if (bypass !== refuseForeignOrigin) {
        errors.push(`${app}: ${file} must proxy /rt through refuseForeignOrigin from ${shared}`);
      }
    } catch (error) {
      errors.push(`${app}: ${error?.message ?? error}`);
    }
  }
} catch (error) {
  errors.push(error.message);
}
for (const error of errors) console.error(error);
process.exitCode = errors.length ? 1 : 0;
