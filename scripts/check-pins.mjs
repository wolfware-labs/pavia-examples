import { execFileSync } from "node:child_process";
import { basename, dirname, join } from "node:path";
import { listApps } from "./apps.mjs";
import console from "node:console";
import process from "node:process";
import { URL } from "node:url";
import { readFileSync } from "node:fs";
import { loadParser } from "./parser.mjs";

const { parse: parseToml } = loadParser("smol-toml");
const { parse: parseYaml, parseAllDocuments } = loadParser("yaml");
const manifest = "Cargo.toml";
const cargoLock = "Cargo.lock";
const workspace = "pnpm-workspace.yaml";
const pnpmLock = "pnpm-lock.yaml";
const registry = "registry+https://github.com/rust-lang/crates.io-index";
const client = "@pavia/client";
const versionPattern = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;
const pins = new Map();
let baseline;
const errors = [];
const root = join(import.meta.dirname, "..");

function inspect(file, check) {
  try {
    return check(readFileSync(join(root, file), "utf8"));
  } catch (error) {
    errors.push(`${file}: ${error.code === "ENOENT" ? "missing file" : error.message.split("\n")[0]}`);
  }
}

function location(file, text, pattern) {
  const line = text.split("\n").findIndex((value) => pattern.test(value));
  return line < 0 ? file : `${file}:${line + 1}`;
}

function pin(name, value, prefix, where) {
  if (typeof value !== "string" || !value.startsWith(prefix) || !versionPattern.test(value.slice(prefix.length))) {
    errors.push(`${where}: ${name} must be pinned to "${prefix}X.Y.Z"`);
    return;
  }
  const version = value.slice(prefix.length);
  baseline ??= [name, version];
  if (version !== baseline[1]) {
    errors.push(`${where}: ${name} ${version} differs from ${baseline.join(" ")}`);
  }
  pins.set(name, version);
}

function pinned(name) {
  return pins.get(name) ?? baseline?.[1];
}

function workspacePackages(members) {
  if (!Array.isArray(members) || !members.length || members.some(member => typeof member !== "string" || !member)) {
    throw new Error("expected a non-empty workspace member list");
  }
  return members;
}

const localCrates = new Set();
const members = inspect(manifest, (text) => {
  const doc = parseToml(text);
  if (Object.hasOwn(doc, "patch")) {
    errors.push(`${location(manifest, text, /^\s*\[\s*["']?patch\b/)}: patch tables override the registry`);
  }
  for (const name of ["pavia-server", "pavia-codegen"]) {
    const where = location(manifest, text, new RegExp(`^\\s*["']?${name}["']?\\s*=`));
    pin(name, doc.workspace?.dependencies?.[name], "=", where);
  }
  return workspacePackages(doc.workspace?.members);
}) ?? [];

const memberManifests = new Map();
for (const member of members) {
  const file = `${member}/Cargo.toml`;
  inspect(file, (text) => {
    const doc = parseToml(text);
    memberManifests.set(file, doc);
    if (typeof doc.package?.name === "string") localCrates.add(doc.package.name);
    else errors.push(`${file}: missing package.name`);
  });
}

for (const [file, doc] of memberManifests) {
  for (const table of [doc, ...Object.values(doc.target ?? {})]) {
    for (const section of ["dependencies", "dev-dependencies", "build-dependencies"]) {
      for (const [alias, spec] of Object.entries(table[section] ?? {})) {
        const name = spec?.package ?? alias;
        if (name.startsWith("pavia-") && !localCrates.has(name) && spec?.workspace !== true) {
          errors.push(`${file}: ${name} must inherit its workspace dependency`);
        }
      }
    }
  }
}

const dependencySections = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];

function clientEntries(pkg) {
  return dependencySections
    .filter(section => Object.hasOwn(pkg?.[section] ?? {}, client))
    .map(section => pkg[section][client]);
}

function clientCatalog(text) {
  const doc = parseYaml(text);
  const where = location(workspace, text, /^\s*["']?@pavia\/client["']?\s*:/);
  pin(client, doc.catalog?.[client], "", where);
  if (Object.values(doc.catalogs ?? {}).some(entries => Object.hasOwn(entries ?? {}, client))) {
    errors.push(`${workspace}: ${client} belongs only in the default catalog`);
  }
  return workspacePackages(doc.packages);
}

const clientImporters = new Set();
const webPackages = inspect(workspace, clientCatalog) ?? [];
try {
  for (const app of listApps(root)) {
    if (members.length && !members.includes(`${app}/server`)) errors.push(`${manifest}: missing workspace member ${app}/server`);
    if (webPackages.length && !webPackages.includes(`${app}/web`)) errors.push(`${workspace}: missing workspace package ${app}/web`);
  }
} catch (error) {
  errors.push(error.message);
}

try {
  const env = { ...process.env };
  for (const key of ["GIT_LITERAL_PATHSPECS", "GIT_GLOB_PATHSPECS", "GIT_ICASE_PATHSPECS", "GIT_NOGLOB_PATHSPECS"]) {
    delete env[key];
  }
  const paths = [cargoLock, pnpmLock, manifest, workspace].map(file => `:(glob)**/${file}`);
  const listing = execFileSync("git", ["ls-files", "-z", "--", ...paths], {
    cwd: root, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  });
  const tracked = new Set(listing.split("\0").filter(file => file.includes("/")));
  for (const file of memberManifests.keys()) {
    if (!tracked.has(file)) errors.push(`${file}: missing from the git index`);
  }
  for (const file of tracked) {
    const name = basename(file);
    const workspaceError = `${file}: only the root may define a workspace`;
    if (name === workspace) {
      errors.push(workspaceError);
      continue;
    }
    if (name !== manifest) {
      errors.push(`${file}: use the repository root lockfile`);
      continue;
    }
    const member = members.includes(dirname(file));
    const doc = member ? memberManifests.get(file) : inspect(file, parseToml);
    if (doc && Object.hasOwn(doc, "workspace")) errors.push(workspaceError);
  }
} catch (error) {
  const detail = error.stderr || error.message;
  errors.push(`git ls-files: ${detail.split("\n")[0]}`);
}

for (const member of [".", ...webPackages]) {
  const file = join(member, "package.json");
  inspect(file, (text) => {
    const entries = clientEntries(JSON.parse(text));
    if (!entries.length && member === ".") return;
    const where = location(file, text, /"@pavia\/client"\s*:/);
    if (!entries.length) errors.push(`${where}: missing ${client} dependency`);
    for (const version of entries) {
      if (version !== "catalog:") errors.push(`${where}: ${client} must use "catalog:", found ${JSON.stringify(version)}`);
    }
    clientImporters.add(member);
  });
}

inspect(cargoLock, (text) => {
  const packages = parseToml(text).package;
  if (!Array.isArray(packages)) throw new Error("expected [[package]] entries");
  const required = new Set(["pavia-server", "pavia-codegen"]);
  const knownMembers = members.length > 0 && localCrates.size === members.length;
  for (const entry of packages) {
    if (typeof entry.name !== "string") throw new Error("package entry is missing its name");
    const direct = pins.has(entry.name) || required.has(entry.name);
    if (!entry.name.startsWith("pavia-") || localCrates.has(entry.name) || (!knownMembers && !direct)) continue;
    required.delete(entry.name);
    const version = pinned(entry.name);
    if (entry.source !== registry || (version !== undefined && entry.version !== version)) {
      errors.push(`${cargoLock}: ${entry.name} ${entry.version} must resolve to the pinned crates.io release`);
    } else if (typeof entry.checksum !== "string" || !entry.checksum.trim()) {
      errors.push(`${cargoLock}: ${entry.name} ${entry.version} must have a non-empty crates.io checksum`);
    }
  }
  for (const name of required) errors.push(`${cargoLock}: missing ${name} package`);
});

function registryResolution(resolution) {
  if (typeof resolution?.integrity !== "string" || !resolution.integrity) return false;
  if (Object.keys(resolution).some((key) => key !== "integrity" && key !== "tarball")) return false;
  if (!Object.hasOwn(resolution, "tarball")) return true;
  const url = URL.parse(resolution.tarball);
  return url?.protocol === "https:" && url.host === "registry.npmjs.org" && !url.username && !url.password;
}

inspect(pnpmLock, (text) => {
  const docs = parseAllDocuments(text).map((doc) => {
    if (doc.errors.length) throw doc.errors[0];
    return doc.toJS();
  });
  const applications = docs.filter(doc => doc?.importers?.["."] && !doc.importers["."].packageManagerDependencies);
  if (applications.length !== 1) throw new Error("expected one application lock document");
  const lock = applications[0];
  const entries = Object.entries(lock.packages ?? {}).filter(([id]) => id.startsWith(`${client}@`));
  const selected = lock.catalogs?.default?.[client];
  const version = pinned(client) ?? selected?.version;
  let valid = versionPattern.test(version) && selected?.specifier === version && selected.version === version &&
    entries.length === 1 && entries[0][0] === `${client}@${version}` && registryResolution(entries[0][1]?.resolution);
  let local = entries.some(([id]) => id.startsWith(`${client}@file:`));
  for (const member of new Set([...clientImporters, ...Object.keys(lock.importers)])) {
    const importer = lock.importers[member];
    const dependencies = clientEntries(importer);
    if (!dependencies.length && !clientImporters.has(member)) continue;
    if (!dependencySections.some(section => importer?.[section])) {
      errors.push(`${pnpmLock}: missing ${member} importer dependencies`);
      continue;
    }
    valid &&= dependencies.length > 0 && dependencies.every(dep => dep?.specifier === "catalog:" && dep.version === version);
    local ||= dependencies.some(dep => dep?.version?.startsWith?.("file:"));
  }
  if (!valid) {
    const detail = local ? " (found a file: dependency)" : "";
    errors.push(`${pnpmLock}: ${client} must resolve to its exact npm registry release${detail}`);
  }
});

for (const error of errors) console.error(error);
process.exitCode = errors.length ? 1 : 0;
