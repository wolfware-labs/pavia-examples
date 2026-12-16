import console from "node:console";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { isDeepStrictEqual } from "node:util";
import { listApps } from "./apps.mjs";
import { loadParser } from "./parser.mjs";

const { parse } = loadParser("yaml");
const root = join(import.meta.dirname, "..");
const verdict = {
  env: { RESULTS: "${{ toJSON(needs.*.result) }}" },
  run: `jq -e 'length > 0 and all(. == "success")' <<< "$RESULTS"`,
};
const errors = [];

function checkNeededJob(id, job) {
  if (Object.hasOwn(job, "continue-on-error")) errors.push(`${id}: continue-on-error is not allowed`);
  for (const [index, step] of (job.steps ?? []).entries()) {
    if (Object.hasOwn(step, "continue-on-error")) {
      errors.push(`${id}: step ${index + 1} continue-on-error is not allowed`);
    }
  }
}

function checkAggregate(jobs) {
  const ci = jobs?.ci;
  if (!ci) {
    errors.push("ci: missing aggregate job");
    return;
  }
  if (ci.if !== "always()") errors.push("ci: if must be always()");
  if (!isDeepStrictEqual(ci.steps, [verdict])) errors.push("ci: steps must be the one RESULTS verdict step");
  if (!Array.isArray(ci.needs)) {
    errors.push("ci: needs must be a list");
    return;
  }
  const jobsToRun = new Set(Object.keys(jobs).filter(id => id !== "ci"));
  for (const id of jobsToRun) {
    if (!ci.needs.includes(id)) errors.push(`ci: needs is missing ${id}`);
  }
  for (const id of ci.needs) {
    if (id === "ci") errors.push("ci: needs must not name ci");
    else if (!jobsToRun.has(id)) errors.push(`ci: needs names no such job ${id}`);
    else checkNeededJob(id, jobs[id]);
  }
}

try {
  const apps = new Set(listApps(root));
  const workflow = parse(readFileSync(join(root, ".github/workflows/ci.yml"), "utf8"));
  checkAggregate(workflow.jobs);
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
