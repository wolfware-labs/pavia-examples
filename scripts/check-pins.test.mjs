import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const checker = fileURLToPath(new URL("./check-pins.mjs", import.meta.url));
const manifest = "demo/server/Cargo.toml";
const cargoLock = "demo/server/Cargo.lock";
const pkg = "demo/web/package.json";
const pnpmLock = "demo/web/pnpm-lock.yaml";
const registry = 'source = "registry+https://github.com/rust-lang/crates.io-index"';
const badClientLock = `${pnpmLock}: @pavia/client must resolve to its exact npm registry release`;
const files = {
  [manifest]: `[package]
name = "pavia-demo-server"
version = "0.1.0"

[dependencies]
pavia-server = "=0.1.0"

[dev-dependencies]
pavia-codegen = "=0.1.0"
`,
  [pkg]: JSON.stringify({ dependencies: { "@pavia/client": "0.1.0" } }),
  [cargoLock]: `version = 4

[[package]]
name = "pavia-demo-server"
version = "0.1.0"

[[package]]
name = "pavia-server"
version = "0.1.0"
${registry}

[[package]]
name = "pavia-codegen"
version = "0.1.0"
${registry}
`,
  [pnpmLock]: `---
lockfileVersion: '9.0'
importers:
  .:
    packageManagerDependencies:
      pnpm:
        specifier: 12.24.0
        version: 12.24.0
---
lockfileVersion: '9.0'
importers:
  .:
    dependencies:
      '@pavia/client':
        specifier: 0.1.0
        version: 0.1.0
packages:
  '@pavia/client@0.1.0':
    resolution: {integrity: sha512-YWJj}
snapshots:
  '@pavia/client@0.1.0': {}
`,
};

function fixture(t, { installed = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), "pavia-pins-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [relative, contents] of Object.entries(files)) {
    mkdirSync(dirname(join(root, relative)), { recursive: true });
    writeFileSync(join(root, relative), contents);
  }
  const script = join(root, "scripts/check-pins.mjs");
  mkdirSync(dirname(script));
  copyFileSync(checker, script);
  if (installed) {
    const modules = fileURLToPath(new URL("../demo/web/node_modules", import.meta.url));
    symlinkSync(modules, join(root, "demo/web/node_modules"), "dir");
  }
  return {
    replace(file, original, replacement) {
      const path = join(root, file);
      const before = readFileSync(path, "utf8");
      assert.ok(before.includes(original));
      writeFileSync(path, before.replace(original, replacement));
    },
    remove(file) {
      rmSync(join(root, file));
    },
    run(cwd = root) {
      const { status, stderr, error } = spawnSync(process.execPath, [script], { cwd, encoding: "utf8" });
      assert.ifError(error);
      return { status, errors: stderr.trim() ? stderr.trim().split("\n") : [] };
    },
  };
}

test("accepts exact registry pins and the local root identified by its manifest", (t) => {
  const tree = fixture(t);
  tree.replace(manifest, "pavia-demo-server", "pavia-example");
  tree.replace(cargoLock, "pavia-demo-server", "pavia-example");
  assert.deepEqual(tree.run(), { status: 0, errors: [] });
});

for (const [name, file, old, replacement, diagnostic] of [
  ["Cargo range", manifest, '"=0.1.0"', '"^0.1.0"', /Cargo\.toml:6.*pavia-server/],
  ["local Cargo table", manifest, '"=0.1.0"', '{ path = "../pavia-server" }', /Cargo\.toml:6.*pavia-server/],
  ["patch table", manifest, "[dependencies]", "[patch.crates-io]\n\n[dependencies]", /Cargo\.toml:5.*patch/],
  ["missing codegen", manifest, 'pavia-codegen = "=0.1.0"', "", /Cargo\.toml.*pavia-codegen/],
  ["codegen version mismatch", manifest, 'pavia-codegen = "=0.1.0"', 'pavia-codegen = "=0.2.0"', /pavia-codegen.*0\.2\.0/],
  ["client version mismatch", pkg, "0.1.0", "0.2.0", /@pavia\/client.*0\.2\.0/],
  ["client range", pkg, "0.1.0", "^0.1.0", /package\.json.*@pavia\/client/],
  ["missing registry source", cargoLock, registry, "", /Cargo\.lock.*pavia-server/],
  ["unregistered transitive crate", cargoLock, "version = 4",
    'version = 4\n\n[[package]]\nname = "pavia-proto"\nversion = "0.1.0"', `${cargoLock}: pavia-proto 0.1.0 must resolve to the pinned crates.io release`],
  ["missing root name", manifest, 'name = "pavia-demo-server"', "", `${manifest}: missing package.name`],
  ["missing locked codegen", cargoLock, 'name = "pavia-codegen"', 'name = "other"', `${cargoLock}: missing pavia-codegen package`],
  ["unnamed lock entry", cargoLock, 'name = "pavia-server"', "", `${cargoLock}: package entry is missing its name`],
  ["missing lock entries", cargoLock, files[cargoLock], "version = 4", `${cargoLock}: expected [[package]] entries`],
  ["missing root importer", pnpmLock, "    dependencies:", "    unused:", `${pnpmLock}: expected one root importer with @pavia/client`],
  ["foreign registry tarball", pnpmLock, "integrity: sha512-YWJj", "integrity: sha512-YWJj, tarball: https://example.org/client.tgz", /pnpm-lock\.yaml.*@pavia\/client/],
  ["non-HTTPS tarball", pnpmLock, "integrity: sha512-YWJj",
    "integrity: sha512-YWJj, tarball: blob:https://registry.npmjs.org/client.tgz", /pnpm-lock\.yaml.*@pavia\/client/],
  ["empty integrity", pnpmLock, "sha512-YWJj", "''", badClientLock],
  ["extra resolution field", pnpmLock, "sha512-YWJj", "sha512-YWJj, path: local", badClientLock],
  ["multiple client packages", pnpmLock, "packages:", "packages:\n  '@pavia/client@0.2.0': {}", badClientLock],
  ["wrong package key", pnpmLock, "@pavia/client@0.1.0", "@pavia/client@0.2.0", badClientLock],
  ["wrong importer specifier", pnpmLock, "specifier: 0.1.0", "specifier: ^0.1.0", badClientLock],
  ["missing imported client", pnpmLock, "'@pavia/client':", "'unrelated':", badClientLock],
  ["invalid lock YAML", pnpmLock, "packages:", "packages: }", /pnpm-lock\.yaml:/],
  ["invalid manifest TOML", manifest, "[package]", "]", /Cargo\.toml:/],
  ["linked importer", pnpmLock, "version: 0.1.0", "version: link:../client", /pnpm-lock\.yaml.*@pavia\/client/],
]) {
  test(`rejects ${name}`, (t) => {
    const tree = fixture(t);
    tree.replace(file, old, replacement);
    const result = tree.run();
    assert.equal(result.status, 1);
    if (typeof diagnostic === "string") assert.deepEqual(result.errors, [diagnostic]);
    else assert.match(result.errors.join("\n"), diagnostic);
  });
}

for (const file of Object.keys(files)) {
  test(`reports a missing ${file}`, (t) => {
    const tree = fixture(t);
    tree.remove(file);
    const result = tree.run();
    assert.equal(result.status, 1);
    assert.equal(result.errors.length, 1);
    assert.ok(result.errors[0].includes(file));
  });
}

test("reports only the two local dependency sources when all four files exist", (t) => {
  const tree = fixture(t);
  tree.replace(cargoLock, registry, "");
  tree.replace(pnpmLock, "'@pavia/client@0.1.0':\n    resolution: {integrity: sha512-YWJj}",
    "'@pavia/client@file:client.tgz':\n    resolution: {integrity: sha512-YWJj, tarball: file:client.tgz}");
  const result = tree.run();
  assert.equal(result.status, 1);
  assert.equal(result.errors.length, 2);
  assert.ok(result.errors.some((line) => /Cargo\.lock.*pavia-server/.test(line)));
  assert.ok(result.errors.some((line) => /pnpm-lock\.yaml.*@pavia\/client.*file:/.test(line)));
});

test("explains how to install the parsers in one line", (t) => {
  const tree = fixture(t, { installed: false });
  assert.deepEqual(tree.run(), { status: 1, errors: ["check-pins: run pnpm install in demo/web first"] });
});

test("checks the same files when started outside the repository", (t) => {
  const tree = fixture(t);
  assert.deepEqual(tree.run(tmpdir()), { status: 0, errors: [] });
});
