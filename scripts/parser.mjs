import console from "node:console";
import { basename } from "node:path";
import process from "node:process";
import { createRequire } from "node:module";

const requireParser = createRequire(import.meta.url);
export function loadParser(name) {
  try {
    return requireParser(name);
  } catch (error) {
    if (error.code !== "MODULE_NOT_FOUND") throw error;
    console.error(`${basename(process.argv[1], ".mjs")}: run pnpm install in the repository root first`);
    process.exit(1);
  }
}
