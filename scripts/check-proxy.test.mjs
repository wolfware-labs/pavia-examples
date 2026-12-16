import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { URL } from "node:url";
import { checkFixture } from "./check-fixture.mjs";

const shared = "shared/web/testing/vite-config.mjs";
const pkg = "shared/web/package.json";
const config = "demo/web/vite.config.mjs";
const useShared = `import { appViteConfig } from "examples-page/testing/vite-config";
export default appViteConfig();`;
const entries = `import { refuseForeignOrigin } from "examples-page/testing/vite-config";
const target = "ws://127.0.0.1:1";
const guarded = { target, bypass: refuseForeignOrigin };
const plain = { target };
`;
const wrongProxy = entries + 'export default { server: { proxy: { "/rt": plain } } };';

function addApp(tree, app, source) {
  tree.write(`${app}/server/Cargo.toml`, "");
  tree.write(`${app}/web/package.json`, "{}");
  tree.write(`${app}/web/vite.config.mjs`, source);
  tree.link("../../../shared/web", `${app}/web/node_modules/examples-page`);
}

function fixture(t) {
  const tree = checkFixture(t, "check-proxy.mjs", ["apps.sh", "apps.mjs", "parser.mjs"], {
    [pkg]: readFileSync(new URL(`../${pkg}`, import.meta.url), "utf8"),
    [shared]: readFileSync(new URL(`../${shared}`, import.meta.url), "utf8"),
  });
  addApp(tree, "demo", useShared);
  return tree;
}

function missingGuard(app, map, key = "/rt") {
  return `${app}: ${app}/web/vite.config.mjs must proxy ${map} ${key} through refuseForeignOrigin from ${shared}`;
}

function both(app, key) {
  return [missingGuard(app, "preview", key), missingGuard(app, "server", key)];
}

test("accepts the shared appViteConfig", t => {
  assert.deepEqual(fixture(t).run(), { status: 0, errors: [] });
});

test("awaits a config called in production preview mode", t => {
  const tree = fixture(t);
  tree.write(config, entries + `export default async ({ command, mode, isPreview }) => {
  if (command !== "serve" || mode !== "production" || !isPreview) throw new Error("wrong mode");
  return { server: { proxy: { "/rt": guarded } } };
};`);
  assert.deepEqual(tree.run(), { status: 0, errors: [] });
});

test("accepts a guarded preview override and a guarded server", t => {
  const tree = fixture(t);
  tree.write(config, entries + `export default {
    server: { proxy: { "/rt": guarded } },
    preview: { proxy: { "/rt": guarded, "/api": guarded } },
  };`);
  assert.deepEqual(tree.run(), { status: 0, errors: [] });
});

for (const [label, source, errors] of [
  ["no bypass", '{ server: { proxy: { "/rt": plain } } }', both("demo")],
  ["a different function", '{ server: { proxy: { "/rt": { target, bypass: () => false } } } }', both("demo")],
  ["no target", '{ server: { proxy: { "/rt": { bypass: refuseForeignOrigin } } } }', both("demo")],
  ["no proxy", '{}', [missingGuard("demo", "preview")]],
  ["no /rt in preview", '{ preview: { proxy: { "/api": guarded } } }', [missingGuard("demo", "preview")]],
  ["a string preview map", '{ preview: { proxy: "bad" } }', [missingGuard("demo", "preview")]],
  ["an unguarded preview override", `{
    server: { proxy: { "/rt": guarded } },
    preview: { proxy: { "/rt": plain } },
  }`, [missingGuard("demo", "preview")]],
  ["an unguarded server map", `{
    server: { proxy: { "/rt": plain } },
    preview: { proxy: { "/rt": guarded } },
  }`, [missingGuard("demo", "server")]],
  ["a development-only guard", `({ mode }) => ({
    server: { proxy: { "/rt": mode === "development" ? guarded : plain } },
  })`, both("demo")],
  ["the guard off in preview", `({ isPreview }) => ({
    server: { proxy: { "/rt": isPreview ? plain : guarded } },
  })`, both("demo")],
  ["a second unguarded key", '{ server: { proxy: { "/rt": guarded, "/api": { target: "http://127.0.0.1:1" } } } }', both("demo", "/api")],
  ["a string entry", '{ server: { proxy: { "/rt": guarded, "/x": "http://127.0.0.1:1" } } }', both("demo", "/x")],
]) {
  test(`rejects a config with ${label}`, t => {
    const tree = fixture(t);
    tree.write(config, entries + `export default ${source};`);
    assert.deepEqual(tree.run(), { status: 1, errors });
  });
}

test("reports a missing guard export", t => {
  const tree = fixture(t);
  tree.replace(shared, "export function refuseForeignOrigin", "function refuseForeignOrigin");
  assert.deepEqual(tree.run(), { status: 1, errors: [`${shared}: missing refuseForeignOrigin`] });
});

test("reports the app with no Vite config", t => {
  const tree = fixture(t);
  tree.remove(config);
  const result = tree.run();
  assert.equal(result.status, 1);
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0], /^demo: .*demo\/web\/vite\.config\.mjs/);
});

test("reports only the app with the wrong proxy", t => {
  const tree = fixture(t);
  addApp(tree, "lab", wrongProxy);
  assert.deepEqual(tree.run(), { status: 1, errors: both("lab") });
});

test("keeps checking apps after a config throws", t => {
  const tree = fixture(t);
  tree.write(config, 'export default () => { throw new Error("config failed"); };');
  addApp(tree, "lab", wrongProxy);
  assert.deepEqual(tree.run(), { status: 1, errors: ["demo: config failed", ...both("lab")] });
});

test("rejects failed app discovery", t => {
  const tree = fixture(t);
  tree.write("scripts/apps.sh", "exit 1\n");
  assert.deepEqual(tree.run(), { status: 1, errors: ["apps.sh exited with status 1"] });
});
