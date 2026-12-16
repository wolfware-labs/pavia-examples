import assert from "node:assert/strict";
import test from "node:test";
import { checkFixture } from "./check-fixture.mjs";

const workflow = ".github/workflows/ci.yml";
const files = {
  "demo/server/Cargo.toml": "",
  "demo/web/package.json": "{}",
  [workflow]: "jobs:\n  e2e:\n    strategy:\n      matrix:\n        include:\n          - app: demo\n",
};

function fixture(t) {
  return checkFixture(t, "check-workflow.mjs", ["apps.sh", "apps.mjs", "parser.mjs"], files);
}

test("accepts one e2e row per app", t => {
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
]) {
  test(`rejects ${label}`, t => {
    const tree = fixture(t);
    edit(tree);
    assert.deepEqual(tree.run(), { status: 1, errors: [diagnostic] });
  });
}
