import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import test from "node:test";
import { parse } from "yaml";
import { checkFixture } from "./check-fixture.mjs";

const workflow = ".github/workflows/ci.yml";
const verdict = `    steps:
      - env:
          RESULTS: \${{ toJSON(needs.*.result) }}
        run: jq -e 'length > 0 and all(. == "success")' <<< "$RESULTS"
`;
const wrongVerdict = "ci: steps must be the one RESULTS verdict step";
const aggregate = `  ci:
    if: always()
    needs: [e2e, web]
${verdict}`;
const files = {
  "demo/server/Cargo.toml": "",
  "demo/web/package.json": "{}",
  [workflow]: `jobs:
  e2e:
    strategy:
      matrix:
        include:
          - app: demo
  web: {}
${aggregate}`,
};

function fixture(t) {
  return checkFixture(t, "check-workflow.mjs", ["apps.sh", "apps.mjs", "parser.mjs"], files);
}

test("accepts one e2e row per app and an aggregate that needs every other job", t => {
  assert.deepEqual(fixture(t).run(), { status: 0, errors: [] });
});

for (const [label, edit, diagnostic] of [
  ["missing row", tree => {
    tree.write("lab/server/Cargo.toml", "");
    tree.write("lab/web/package.json", "{}");
  }, "lab: missing e2e row"],
  ["orphan row", tree => tree.replace(workflow, "- app: demo", "- app: demo\n          - app: lab"), "lab: no such app"],
  ["duplicate row", tree => tree.replace(workflow, "- app: demo", "- app: demo\n          - app: demo"), "demo: duplicate e2e row"],
  ["failed app discovery", tree => tree.write("scripts/apps.sh", "exit 1\n"), "apps.sh exited with status 1"],
  ["empty app list", tree => tree.remove("demo/server/Cargo.toml"), "apps.sh returned an empty list"],
  ["missing aggregate", tree => tree.replace(workflow, aggregate, ""), "ci: missing aggregate job"],
  ["missing condition", tree => tree.replace(workflow, "if: always()", ""), "ci: if must be always()"],
  ["different condition", tree => tree.replace(workflow, "always()", "success()"), "ci: if must be always()"],
  ["missing needs", tree => tree.replace(workflow, "needs: [e2e, web]", ""), "ci: needs must be a list"],
  ["string needs", tree => tree.replace(workflow, "[e2e, web]", "e2e"), "ci: needs must be a list"],
  ["missing job", tree => tree.replace(workflow, "[e2e, web]", "[e2e]"), "ci: needs is missing web"],
  ["unknown job", tree => tree.replace(workflow, "[e2e, web]", "[e2e, web, extra]"), "ci: needs names no such job extra"],
  ["self dependency", tree => tree.replace(workflow, "[e2e, web]", "[e2e, web, ci]"), "ci: needs must not name ci"],
]) {
  test(`rejects ${label}`, t => {
    const tree = fixture(t);
    edit(tree);
    assert.deepEqual(tree.run(), { status: 1, errors: [diagnostic] });
  });
}

test("reports each broken part of the aggregate", t => {
  const tree = fixture(t);
  tree.replace(workflow, aggregate, "  ci:\n    needs: [extra]\n" + verdict);
  assert.deepEqual(tree.run(), {
    status: 1,
    errors: ["ci: if must be always()", "ci: needs is missing e2e", "ci: needs is missing web", "ci: needs names no such job extra"],
  });
});

for (const [label, replacement] of [
  ["a constant verdict", "    steps:\n      - run: true\n"],
  ["a weakened filter", verdict.replace('all(. == "success")', 'all(. != "failure")')],
  ["a second step", verdict + "      - run: echo extra\n"],
  ["a different RESULTS expression", verdict.replace("needs.*.result", "needs.web.result")],
  ["missing steps", ""],
]) {
  test(`rejects ${label}`, t => {
    const tree = fixture(t);
    tree.replace(workflow, verdict, replacement);
    assert.deepEqual(tree.run(), { status: 1, errors: [wrongVerdict] });
  });
}

test("rejects continue-on-error on a needed job", t => {
  const tree = fixture(t);
  tree.replace(workflow, "web: {}", "web: { continue-on-error: true }");
  assert.deepEqual(tree.run(), { status: 1, errors: ["web: continue-on-error is not allowed"] });
});

test("reports each continue-on-error step by its one-based position", t => {
  const tree = fixture(t);
  tree.replace(workflow, "web: {}", `web:
    steps:
      - run: echo first
      - run: echo second
        continue-on-error: \${{ true }}
      - run: echo third
        continue-on-error: false`);
  assert.deepEqual(tree.run(), {
    status: 1,
    errors: ["web: step 2 continue-on-error is not allowed", "web: step 3 continue-on-error is not allowed"],
  });
});

test("the CI verdict accepts only a nonempty list of successes", () => {
  const { jobs } = parse(readFileSync(join(import.meta.dirname, "..", workflow), "utf8"));
  const { run } = jobs.ci.steps[0];
  for (const [input, passes] of [
    ['["success","success"]', true],
    ['["success","failure"]', false],
    ['["cancelled"]', false],
    ['["skipped"]', false],
    ["[]", false],
    ["null", false],
  ]) {
    const result = spawnSync("bash", ["-c", run], { env: { ...process.env, RESULTS: input } });
    assert.ifError(result.error);
    assert.equal(result.signal, null, input);
    assert.equal(result.status === 0, passes, input);
  }
});
