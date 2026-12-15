import console from "node:console";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { listApps } from "./apps.mjs";
import { loadParser } from "./parser.mjs";

const { parse } = loadParser("yaml");
const root = join(import.meta.dirname, "..");
const errors = [];
try {
  const apps = new Set(listApps(root));
  const workflow = parse(readFileSync(join(root, ".github/workflows/ci.yml"), "utf8"));
  const rows = workflow.jobs?.e2e?.strategy?.matrix?.include;
  if (!Array.isArray(rows)) throw new Error("expected an e2e matrix include list");
  const seen = new Set();
  for (const { app } of rows) {
    if (!apps.has(app)) errors.push(`${app}: no such app`);
    if (seen.has(app)) errors.push(`${app}: duplicate e2e row`);
    seen.add(app);
  }
  for (const app of apps) {
    if (!seen.has(app)) errors.push(`${app}: missing e2e row`);
  }
} catch (error) {
  errors.push(error.message);
}
for (const error of errors) console.error(error);
process.exitCode = errors.length ? 1 : 0;
