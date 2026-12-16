import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { URL } from "node:url";
import { checkFixture } from "./check-fixture.mjs";

const shared = "shared/web/testing/vite-config.mjs";
const config = "demo/web/vite.config.mjs";
const useShared = `import { appViteConfig } from "../../${shared}";
export default appViteConfig();`;
const wrongProxy = 'export default { server: { proxy: { "/rt": { target: "ws://127.0.0.1:1" } } } };';

function fixture(t) {
  return checkFixture(t, "check-proxy.mjs", ["apps.sh", "apps.mjs", "parser.mjs"], {
    "demo/server/Cargo.toml": "",
    "demo/web/package.json": "{}",
    [shared]: readFileSync(new URL(`../${shared}`, import.meta.url), "utf8"),
    [config]: useShared,
  });
}

function missingGuard(app) {
  return `${app}: ${app}/web/vite.config.mjs must proxy /rt through refuseForeignOrigin from ${shared}`;
}

test("accepts the shared appViteConfig", t => {
  assert.deepEqual(fixture(t).run(), { status: 0, errors: [] });
});

test("awaits a config called in development serve mode", t => {
  const tree = fixture(t);
  tree.write(config, `import { refuseForeignOrigin } from "../../${shared}";
export default async ({ command, mode }) => {
  if (command !== "serve" || mode !== "development") throw new Error("wrong mode");
  return { server: { proxy: { "/rt": { bypass: refuseForeignOrigin } } } };
};`);
  assert.deepEqual(tree.run(), { status: 0, errors: [] });
});

for (const [label, source] of [
  ["no bypass", wrongProxy],
  ["a different function", 'export default { server: { proxy: { "/rt": { bypass: () => false } } } };'],
]) {
  test(`rejects a proxy with ${label}`, t => {
    const tree = fixture(t);
    tree.write(config, source);
    assert.deepEqual(tree.run(), { status: 1, errors: [missingGuard("demo")] });
  });
}

test("reports the app with no Vite config", t => {
  const tree = fixture(t);
  tree.remove(config);
  const result = tree.run();
  assert.equal(result.status, 1);
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0], /^demo: .*demo\/web\/vite\.config\.mjs/);
});

function addLab(tree) {
  tree.write("lab/server/Cargo.toml", "");
  tree.write("lab/web/package.json", "{}");
  tree.write("lab/web/vite.config.mjs", wrongProxy);
}

test("reports only the app with the wrong proxy", t => {
  const tree = fixture(t);
  addLab(tree);
  assert.deepEqual(tree.run(), { status: 1, errors: [missingGuard("lab")] });
});

test("keeps checking apps after a config throws", t => {
  const tree = fixture(t);
  tree.write(config, 'export default () => { throw new Error("config failed"); };');
  addLab(tree);
  assert.deepEqual(tree.run(), { status: 1, errors: ["demo: config failed", missingGuard("lab")] });
});

test("rejects failed app discovery", t => {
  const tree = fixture(t);
  tree.write("scripts/apps.sh", "exit 1\n");
  assert.deepEqual(tree.run(), { status: 1, errors: ["apps.sh exited with status 1"] });
});
