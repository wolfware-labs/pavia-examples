import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { checkFixture } from "./check-fixture.mjs";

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

const catalog = "catalog:\n  '@pavia/client': 0.1.1\n";
const lockedCatalog = `catalogs:
  default:
    '@pavia/client':
      specifier: 0.1.1
      version: 0.1.1
`;

function lockedCrate(name) {
  return `[[package]]
name = "${name}"
version = "0.1.1"
${registry}
${checksum}`;
}

const files = {
  "package.json": "{}",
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
  [workspace]: `packages:\n  - demo/web\n${catalog}`,
  [pkg]: JSON.stringify({ dependencies: { "@pavia/client": "catalog:" } }),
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
${lockedCatalog}importers:
  .: {}
  demo/web:
    dependencies:
      '@pavia/client':
        specifier: 'catalog:'
        version: 0.1.1
packages:
  '@pavia/client@0.1.1':
    resolution: {integrity: sha512-YWJj}
snapshots:
  '@pavia/client@0.1.1': {}
`,
};

function fixture(t, { initGit = true, ...options } = {}) {
  const tree = checkFixture(t, "check-pins.mjs", ["parser.mjs", "apps.sh", "apps.mjs"], files, options);
  if (initGit) tree.initGit();
  return tree;
}

test("accepts exact registry pins and the local root identified by its manifest", (t) => {
  const tree = fixture(t);
  tree.replace(server, "pavia-demo-server", "pavia-example");
  tree.replace(cargoLock, "pavia-demo-server", "pavia-example");
  assert.deepEqual(tree.run(), { status: 0, errors: [] });
});

const differentClient = `${workspace}:4: @pavia/client 0.2.0 differs from pavia-server 0.1.1`;

test("reports only the crate mismatch when the lock matches the client catalog", t => {
  const tree = fixture(t);
  tree.replace(workspace, "0.1.1", "0.2.0");
  tree.write(pnpmLock, files[pnpmLock].replaceAll("0.1.1", "0.2.0"));
  assert.deepEqual(tree.run(), { status: 1, errors: [differentClient] });
});

test("reports both the crate mismatch and a stale client lock", t => {
  const tree = fixture(t);
  tree.replace(workspace, "0.1.1", "0.2.0");
  assert.deepEqual(tree.run(), { status: 1, errors: [differentClient, badClientLock] });
});

for (const [name, file, old, replacement, diagnostic] of [
  ["Cargo range", manifest, '"=0.1.1"', '"^0.1.1"', /Cargo\.toml:5.*pavia-server/],
  ["local Cargo table", manifest, '"=0.1.1"', '{ path = "../pavia-server" }', /Cargo\.toml:5.*pavia-server/],
  ["patch table", manifest, "[workspace.dependencies]", "[patch.crates-io]\n\n[workspace.dependencies]", /Cargo\.toml:4.*patch/],
  ["missing codegen", manifest, 'pavia-codegen = "=0.1.1"', "", /Cargo\.toml.*pavia-codegen/],
  ["codegen version mismatch", manifest, 'pavia-codegen = "=0.1.1"', 'pavia-codegen = "=0.2.0"', /pavia-codegen.*0\.2\.0/],
  ["client version in the package", pkg, "catalog:", "0.1.1", /package\.json.*@pavia\/client.*catalog:/],
  ["explicit default catalog", pkg, "catalog:", "catalog:default", /package\.json.*@pavia\/client.*catalog:/],
  ["missing catalog", workspace, catalog, "", /pnpm-workspace\.yaml.*@pavia\/client/],
  ["missing catalog entry", workspace, "@pavia/client", "other", /pnpm-workspace\.yaml.*@pavia\/client/],
  ["named catalog", workspace, catalog, `${catalog}catalogs:\n  extra:\n    '@pavia/client': 0.1.1`, /pnpm-workspace\.yaml.*@pavia\/client/],
  ["invalid workspace YAML", workspace, catalog, "catalog: }", /pnpm-workspace\.yaml:/],
  ["missing locked catalog", pnpmLock, lockedCatalog, "", badClientLock],
  ["missing locked catalog entry", pnpmLock, lockedCatalog, "catalogs:\n  default: {}\n", badClientLock],
  ["wrong locked catalog specifier", pnpmLock, "specifier: 0.1.1", "specifier: ^0.1.1", badClientLock],
  ["wrong locked catalog version", pnpmLock, "version: 0.1.1", "version: 0.2.0", badClientLock],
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
  ["missing app importer dependencies", pnpmLock, "    dependencies:", "    unused:", `${pnpmLock}: missing demo/web importer dependencies`],
  ["foreign registry tarball", pnpmLock, "integrity: sha512-YWJj", "integrity: sha512-YWJj, tarball: https://example.org/client.tgz", /pnpm-lock\.yaml.*@pavia\/client/],
  ["non-HTTPS tarball", pnpmLock, "integrity: sha512-YWJj",
    "integrity: sha512-YWJj, tarball: blob:https://registry.npmjs.org/client.tgz", /pnpm-lock\.yaml.*@pavia\/client/],
  ["empty integrity", pnpmLock, "sha512-YWJj", "''", badClientLock],
  ["extra resolution field", pnpmLock, "sha512-YWJj", "sha512-YWJj, path: local", badClientLock],
  ["multiple client packages", pnpmLock, "packages:", "packages:\n  '@pavia/client@0.2.0': {}", badClientLock],
  ["wrong package key", pnpmLock, "@pavia/client@0.1.1", "@pavia/client@0.2.0", badClientLock],
  ["wrong importer specifier", pnpmLock, "specifier: 'catalog:'", "specifier: 0.1.1", badClientLock],
  ["missing imported client", pnpmLock, "      '@pavia/client':", "      'unrelated':", badClientLock],
  ["invalid lock YAML", pnpmLock, "packages:", "packages: }", /pnpm-lock\.yaml:/],
  ["invalid manifest TOML", manifest, "[workspace]", "]", /Cargo\.toml:/],
  ["linked importer", pnpmLock, "        version: 0.1.1", "        version: link:../client", badClientLock],
]) {
  test(`rejects ${name}`, (t) => {
    const tree = fixture(t);
    tree.replace(file, old, replacement);
    const result = tree.run();
    assert.equal(result.status, 1);
    if (typeof diagnostic === "string") assert.deepEqual(result.errors, [diagnostic]);
    else {
      if ([workspace, pkg, pnpmLock].includes(file)) assert.equal(result.errors.length, 1);
      assert.match(result.errors.join("\n"), diagnostic);
    }
  });
}

for (const value of ["^0.1.1", "latest", "npm:other@0.1.1", "link:../client", "file:client.tgz"]) {
  test(`rejects ${value} in the client catalog`, t => {
    const tree = fixture(t);
    tree.replace(workspace, "0.1.1", value);
    assert.deepEqual(tree.run(), {
      status: 1, errors: [`${workspace}:4: @pavia/client must be pinned to "X.Y.Z"`],
    });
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
    const expected = [`${file}: missing file`];
    if (file === server || file === pkg) expected.push("apps.sh returned an empty list");
    assert.deepEqual(result.errors.sort(), expected.sort());
  });
}

test("checks the client lock against the crate pin without package.json", (t) => {
  const tree = fixture(t);
  tree.remove(pkg);
  tree.replace(pnpmLock, files[pnpmLock], files[pnpmLock].replaceAll("0.1.1", "0.2.0"));
  assert.deepEqual(tree.run(), { status: 1, errors: ["apps.sh returned an empty list", `${pkg}: missing file`, badClientLock] });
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

for (const [label, file, expected] of [
  ["Cargo members", manifest, "lab/server"],
  ["pnpm packages", workspace, "lab/web"],
]) {
  test(`requires every app in the ${label}`, t => {
    const tree = fixture(t);
    tree.write("lab/server/Cargo.toml", files[server]);
    tree.write("lab/web/package.json", files[pkg]);
    const result = tree.run();
    assert.equal(result.status, 1);
    assert.ok(result.errors.some(line => line.includes(file) && line.includes(expected)));
  });
}

for (const file of ["lab/server/Cargo.lock", "lab/web/pnpm-lock.yaml", "tools/Cargo.toml", server]) {
  test(`rejects tracked nested workspace files at ${file}`, t => {
    const tree = fixture(t);
    if (file === server) tree.replace(server, "[package]", "[workspace]\n\n[package]");
    else tree.write(file, file.endsWith(".toml") ? "[workspace]\n" : "");
    tree.track(file);
    const result = tree.run();
    assert.equal(result.status, 1);
    assert.ok(result.errors.some(line => line.includes(file)));
  });
}

test("reports git's first error outside a repository", t => {
  const tree = fixture(t, { initGit: false });
  assert.deepEqual(tree.run(undefined, { LC_ALL: "C", GIT_CEILING_DIRECTORIES: tmpdir() }), {
    status: 1, errors: ["git ls-files: fatal: not a git repository (or any of the parent directories): .git"],
  });
});

for (const variable of ["GIT_LITERAL_PATHSPECS", "GIT_GLOB_PATHSPECS", "GIT_ICASE_PATHSPECS", "GIT_NOGLOB_PATHSPECS"]) {
  test(`rejects a nested lockfile with ${variable} set`, t => {
    const tree = fixture(t);
    tree.write("lab/Cargo.lock", "");
    tree.track("lab/Cargo.lock");
    assert.deepEqual(tree.run(undefined, { [variable]: "1" }), {
      status: 1, errors: ["lab/Cargo.lock: use the repository root lockfile"],
    });
  });
}

test("rejects a Cargo member manifest missing from the git index", t => {
  const tree = fixture(t, { initGit: false });
  tree.remove(server);
  tree.initGit();
  tree.write(server, files[server]);
  assert.deepEqual(tree.run(), { status: 1, errors: [`${server}: missing from the git index`] });
});

test("rejects a tracked nested pnpm workspace file", t => {
  const tree = fixture(t);
  tree.write("lab/pnpm-workspace.yaml", "packages: []\n");
  tree.track("lab/pnpm-workspace.yaml");
  assert.deepEqual(tree.run(), {
    status: 1, errors: ["lab/pnpm-workspace.yaml: only the root may define a workspace"],
  });
});

test("ignores untracked nested workspace files", t => {
  const tree = fixture(t);
  tree.write("lab/pnpm-workspace.yaml", "packages: []\n");
  tree.write("lab/server/Cargo.lock", "");
  tree.write("scratch/Cargo.toml", "[workspace]\n");
  assert.deepEqual(tree.run(), { status: 0, errors: [] });
});

for (const [script, expected] of [["exit 1", "apps.sh exited with status 1"], ["exit 0", "apps.sh returned an empty list"]]) {
  test(`reports discovery failure: ${expected}`, t => {
    const tree = fixture(t);
    tree.write("scripts/apps.sh", script);
    assert.deepEqual(tree.run(), { status: 1, errors: [expected] });
  });
}

const sections = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];
for (const file of ["package.json", pkg]) {
  for (const section of sections) {
    test(`rejects a client range in ${file} ${section}`, t => {
      const tree = fixture(t);
      const manifest = JSON.parse(files[file]);
      manifest[section] = { "@pavia/client": "^0.1.1" };
      tree.write(file, JSON.stringify(manifest));
      const result = tree.run();
      assert.equal(result.status, 1);
      assert.ok(result.errors.some(line => line.startsWith(file) && line.includes("@pavia/client")));
    });
  }
}

for (const section of sections) {
  test(`checks the root lock importer under ${section}`, t => {
    const tree = fixture(t);
    tree.replace(pnpmLock, "  .: {}", `  .:\n    ${section}:\n      '@pavia/client': {specifier: 'catalog:', version: link:../client}`);
    assert.deepEqual(tree.run(), { status: 1, errors: [badClientLock] });
  });
}

test("checks client entries even in an extra importer", t => {
  const tree = fixture(t);
  tree.replace(pnpmLock, "  .: {}", "  .: {}\n  tools:\n    devDependencies:\n      '@pavia/client': {specifier: 'catalog:', version: 0.2.0}");
  assert.deepEqual(tree.run(), { status: 1, errors: [badClientLock] });
});

test("accepts the locked registry version in another dependency section", t => {
  const tree = fixture(t);
  tree.replace(pkg, '"dependencies"', '"devDependencies"');
  tree.replace(pnpmLock, "    dependencies:", "    devDependencies:");
  assert.deepEqual(tree.run(), { status: 0, errors: [] });
});

test("requires an importer entry for a root client pin", t => {
  const tree = fixture(t);
  tree.write("package.json", files[pkg]);
  const result = tree.run();
  assert.equal(result.status, 1);
  assert.ok(result.errors.some(line => line.includes("importer")));
});
