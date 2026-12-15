import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import process from "node:process";
import { fileURLToPath, URL } from "node:url";

const checker = fileURLToPath(new URL("./check-pins.mjs", import.meta.url));
const manifest = "Cargo.toml";
const server = "demo/server/Cargo.toml";
const web = "demo/web";
const workspace = "pnpm-workspace.yaml";
const cargoLock = "Cargo.lock";
const pkg = join(web, "package.json");
const pnpmLock = "pnpm-lock.yaml";
const registry = 'source = "registry+https://github.com/rust-lang/crates.io-index"';
const badClientLock = `${pnpmLock}: @pavia/client must resolve to its exact npm registry release`;
const checksum = 'checksum = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"';

function lockedCrate(name) {
  return `[[package]]
name = "${name}"
version = "0.1.1"
${registry}
${checksum}`;
}

const files = {
  [manifest]: `[workspace]
members = ["demo/server"]

[workspace.dependencies]
pavia-server = "=0.1.1"
pavia-codegen = "=0.1.1"
`,
  [server]: `[package]
name = "pavia-demo-server"
version = "0.1.0"

[dependencies]
pavia-server.workspace = true

[dev-dependencies]
pavia-codegen.workspace = true
`,
  [workspace]: "packages:\n  - demo/web\n",
  [pkg]: JSON.stringify({ dependencies: { "@pavia/client": "0.1.1" } }),
  [cargoLock]: `version = 4

[[package]]
name = "pavia-demo-server"
version = "0.1.0"

${lockedCrate("pavia-server")}

${lockedCrate("pavia-codegen")}

${lockedCrate("pavia-proto")}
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
  .: {}
  demo/web:
    dependencies:
      '@pavia/client':
        specifier: 0.1.1
        version: 0.1.1
packages:
  '@pavia/client@0.1.1':
    resolution: {integrity: sha512-YWJj}
snapshots:
  '@pavia/client@0.1.1': {}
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
    const modules = fileURLToPath(new URL("../node_modules", import.meta.url));
    symlinkSync(modules, join(root, "node_modules"), "dir");
  }
  return {
    replace(file, original, replacement) {
      const path = join(root, file);
      const before = readFileSync(path, "utf8");
      assert.ok(before.includes(original));
      writeFileSync(path, before.replace(original, replacement));
    },
    write(file, contents) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), contents);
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
  tree.replace(server, "pavia-demo-server", "pavia-example");
  tree.replace(cargoLock, "pavia-demo-server", "pavia-example");
  assert.deepEqual(tree.run(), { status: 0, errors: [] });
});

for (const [name, file, old, replacement, diagnostic] of [
  ["Cargo range", manifest, '"=0.1.1"', '"^0.1.1"', /Cargo\.toml:5.*pavia-server/],
  ["local Cargo table", manifest, '"=0.1.1"', '{ path = "../pavia-server" }', /Cargo\.toml:5.*pavia-server/],
  ["patch table", manifest, "[workspace.dependencies]", "[patch.crates-io]\n\n[workspace.dependencies]", /Cargo\.toml:4.*patch/],
  ["missing codegen", manifest, 'pavia-codegen = "=0.1.1"', "", /Cargo\.toml.*pavia-codegen/],
  ["codegen version mismatch", manifest, 'pavia-codegen = "=0.1.1"', 'pavia-codegen = "=0.2.0"', /pavia-codegen.*0\.2\.0/],
  ["client version mismatch", pkg, "0.1.1", "0.2.0", /@pavia\/client.*0\.2\.0/],
  ["client range", pkg, "0.1.1", "^0.1.1", /package\.json.*@pavia\/client/],
  ["missing registry source", cargoLock, registry, "", /Cargo\.lock.*pavia-server/],
  ["unregistered transitive crate", cargoLock, lockedCrate("pavia-proto"),
    lockedCrate("pavia-proto").replace(registry, ""), `${cargoLock}: pavia-proto 0.1.1 must resolve to the pinned crates.io release`],
  ["transitive crate at another release", cargoLock, lockedCrate("pavia-proto"),
    lockedCrate("pavia-proto").replace('version = "0.1.1"', 'version = "0.1.2"'),
    `${cargoLock}: pavia-proto 0.1.2 must resolve to the pinned crates.io release`],
  ["missing member name", server, 'name = "pavia-demo-server"', "", `${server}: missing package.name`],
  ["missing locked codegen", cargoLock, 'name = "pavia-codegen"', 'name = "other"', `${cargoLock}: missing pavia-codegen package`],
  ["unnamed lock entry", cargoLock, 'name = "pavia-server"', "", `${cargoLock}: package entry is missing its name`],
  ["missing lock entries", cargoLock, files[cargoLock], "version = 4", `${cargoLock}: expected [[package]] entries`],
  ["missing root importer", pnpmLock, "    dependencies:", "    unused:", `${pnpmLock}: missing demo/web importer dependencies`],
  ["foreign registry tarball", pnpmLock, "integrity: sha512-YWJj", "integrity: sha512-YWJj, tarball: https://example.org/client.tgz", /pnpm-lock\.yaml.*@pavia\/client/],
  ["non-HTTPS tarball", pnpmLock, "integrity: sha512-YWJj",
    "integrity: sha512-YWJj, tarball: blob:https://registry.npmjs.org/client.tgz", /pnpm-lock\.yaml.*@pavia\/client/],
  ["empty integrity", pnpmLock, "sha512-YWJj", "''", badClientLock],
  ["extra resolution field", pnpmLock, "sha512-YWJj", "sha512-YWJj, path: local", badClientLock],
  ["multiple client packages", pnpmLock, "packages:", "packages:\n  '@pavia/client@0.2.0': {}", badClientLock],
  ["wrong package key", pnpmLock, "@pavia/client@0.1.1", "@pavia/client@0.2.0", badClientLock],
  ["wrong importer specifier", pnpmLock, "specifier: 0.1.1", "specifier: ^0.1.1", badClientLock],
  ["missing imported client", pnpmLock, "'@pavia/client':", "'unrelated':", badClientLock],
  ["invalid lock YAML", pnpmLock, "packages:", "packages: }", /pnpm-lock\.yaml:/],
  ["invalid manifest TOML", manifest, "[workspace]", "]", /Cargo\.toml:/],
  ["linked importer", pnpmLock, "version: 0.1.1", "version: link:../client", /pnpm-lock\.yaml.*@pavia\/client/],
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

for (const name of ["pavia-server", "pavia-codegen", "pavia-proto"]) {
  for (const [label, field] of [
    ["missing", ""],
    ["empty", 'checksum = ""'],
    ["blank", 'checksum = "  "'],
    ["non-string", "checksum = 1"],
  ]) {
    test(`rejects ${name} with a checksum that is ${label}`, (t) => {
      const tree = fixture(t);
      const entry = lockedCrate(name);
      tree.replace(cargoLock, entry, entry.replace(checksum, field));
      assert.deepEqual(tree.run(), {
        status: 1,
        errors: [`${cargoLock}: ${name} 0.1.1 must have a non-empty crates.io checksum`],
      });
    });
  }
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

test("checks the client lock against the crate pin without package.json", (t) => {
  const tree = fixture(t);
  tree.remove(pkg);
  tree.replace(pnpmLock, files[pnpmLock], files[pnpmLock].replaceAll("0.1.1", "0.2.0"));
  assert.deepEqual(tree.run(), { status: 1, errors: [`${pkg}: missing file`, badClientLock] });
});

test("reports only the two local dependency sources when the manifests and locks exist", (t) => {
  const tree = fixture(t);
  tree.replace(cargoLock, registry, "");
  tree.replace(pnpmLock, "'@pavia/client@0.1.1':\n    resolution: {integrity: sha512-YWJj}",
    "'@pavia/client@file:client.tgz':\n    resolution: {integrity: sha512-YWJj, tarball: file:client.tgz}");
  const result = tree.run();
  assert.equal(result.status, 1);
  assert.equal(result.errors.length, 2);
  assert.ok(result.errors.some((line) => /Cargo\.lock.*pavia-server/.test(line)));
  assert.ok(result.errors.some((line) => /pnpm-lock\.yaml.*@pavia\/client.*file:/.test(line)));
});

test("explains how to install the parsers in one line", (t) => {
  const tree = fixture(t, { installed: false });
  assert.deepEqual(tree.run(), { status: 1, errors: ["check-pins: run pnpm install in the repository root first"] });
});

test("checks the same files when started outside the repository", (t) => {
  const tree = fixture(t);
  assert.deepEqual(tree.run(tmpdir()), { status: 0, errors: [] });
});

test("refuses a member that pins Pavia directly", (t) => {
  const tree = fixture(t);
  tree.replace(server, "pavia-server.workspace = true", 'pavia-server = "=0.1.1"');
  assert.match(tree.run().errors.join("\n"), /demo\/server\/Cargo\.toml.*pavia-server.*workspace/);
});

test("checks every listed Cargo member", (t) => {
  const tree = fixture(t);
  tree.replace(manifest, '"demo/server"', '"demo/server", "lab/server"');
  assert.deepEqual(tree.run(), { status: 1, errors: ["lab/server/Cargo.toml: missing file"] });
});

test("checks every listed web package", (t) => {
  const tree = fixture(t);
  tree.replace(workspace, "demo/web", "demo/web\n  - lab/web");
  assert.deepEqual(tree.run(), { status: 1, errors: ["lab/web/package.json: missing file"] });
  tree.write("lab/web/package.json", JSON.stringify({ dependencies: { "@pavia/client": "0.2.0" } }));
  assert.match(tree.run().errors.join("\n"), /lab\/web\/package\.json.*0\.2\.0/);
});

test("requires a locked client for each app", (t) => {
  const tree = fixture(t);
  tree.replace(workspace, "demo/web", "demo/web\n  - lab/web");
  tree.write("lab/web/package.json", files[pkg]);
  assert.deepEqual(tree.run(), { status: 1, errors: [`${pnpmLock}: missing lab/web importer dependencies`] });
});

for (const [label, entry, section] of [
  ["local Pavia override", 'pavia-server = { path = "../pavia-server" }', "[dependencies]"],
  ["target-specific Pavia override", 'pavia-server = "=0.1.1"', "[target.'cfg(unix)'.dependencies]"],
]) {
  test(`refuses a ${label} in a member`, (t) => {
    const tree = fixture(t);
    tree.replace(server, "[dependencies]\npavia-server.workspace = true", `${section}\n${entry}`);
    assert.match(tree.run().errors.join("\n"), /demo\/server\/Cargo\.toml.*pavia-server.*workspace/);
  });
}
