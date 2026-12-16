import console from "node:console";
import { join } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { listApps } from "./apps.mjs";
import { loadParser } from "./parser.mjs";

const { resolveConfig } = loadParser("vite");
const root = join(import.meta.dirname, "..");
const shared = "shared/web/testing/vite-config.mjs";
const errors = [];
process.env.PAVIA_SERVER = "ws://127.0.0.1:1";

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function checkProxy(app, map, proxy, refuseForeignOrigin) {
  function reject(key) {
    errors.push(`${app}: ${app}/web/vite.config.mjs must proxy ${map} ${key} through refuseForeignOrigin from ${shared}`);
  }
  if (map === "server" && proxy === undefined) return;
  if (!isObject(proxy)) {
    reject("/rt");
    return;
  }
  if (map === "preview" && !Object.hasOwn(proxy, "/rt")) reject("/rt");
  for (const [key, entry] of Object.entries(proxy)) {
    if (!isObject(entry) || !entry.target || entry.bypass !== refuseForeignOrigin) reject(key);
  }
}

try {
  const { refuseForeignOrigin } = await import(pathToFileURL(join(root, shared)));
  if (typeof refuseForeignOrigin !== "function") throw new Error(`${shared}: missing refuseForeignOrigin`);
  for (const app of listApps(root)) {
    const web = join(root, app, "web");
    try {
      const config = await resolveConfig(
        { root: web, configFile: join(web, "vite.config.mjs"), logLevel: "silent" },
        "serve", "production", "production", true,
      );
      checkProxy(app, "preview", config.preview.proxy, refuseForeignOrigin);
      checkProxy(app, "server", config.server.proxy, refuseForeignOrigin);
    } catch (error) {
      const message = String(error?.message ?? error).trim().replace(/\s*\n\s*/g, " ");
      errors.push(`${app}: ${message}`);
    }
  }
} catch (error) {
  errors.push(error.message);
}
for (const error of errors) console.error(error);
process.exitCode = errors.length ? 1 : 0;
