import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const requireWeb = createRequire(new URL("../demo/web/package.json", import.meta.url));
function loadParser(name) {
  try {
    return requireWeb(name);
  } catch (error) {
    if (error.code !== "MODULE_NOT_FOUND") throw error;
    console.error("check-pins: run pnpm install in demo/web first");
    process.exit(1);
  }
}

const { parse: parseToml } = loadParser("smol-toml");
const { parseAllDocuments } = loadParser("yaml");
const manifest = "demo/server/Cargo.toml";
const cargoLock = "demo/server/Cargo.lock";
const pkg = "demo/web/package.json";
const pnpmLock = "demo/web/pnpm-lock.yaml";
const registry = "registry+https://github.com/rust-lang/crates.io-index";
const client = "@pavia/client";
const versionPattern = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;
const pins = new Map();
const errors = [];

function inspect(file, check) {
  try {
    return check(readFileSync(new URL(`../${file}`, import.meta.url), "utf8"));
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
  pins.set(name, value.slice(prefix.length));
}

const rootName = inspect(manifest, (text) => {
  const doc = parseToml(text);
  if (Object.hasOwn(doc, "patch")) {
    errors.push(`${location(manifest, text, /^\s*\[\s*["']?patch\b/)}: patch tables override the registry`);
  }
  for (const [section, name] of [["dependencies", "pavia-server"], ["dev-dependencies", "pavia-codegen"]]) {
    const where = location(manifest, text, new RegExp(`^\\s*["']?${name}["']?\\s*=`));
    pin(name, doc[section]?.[name], "=", where);
  }
  if (typeof doc.package?.name !== "string") errors.push(`${manifest}: missing package.name`);
  return doc.package?.name;
});

inspect(pkg, (text) => {
  pin(client, JSON.parse(text)?.dependencies?.[client], "", location(pkg, text, /"@pavia\/client"\s*:/));
});

const baseline = pins.entries().next().value;

function pinned(name) {
  return pins.get(name) ?? baseline?.[1];
}

for (const [name, version] of pins) {
  if (version !== baseline[1]) {
    errors.push(`${name === client ? pkg : manifest}: ${name} ${version} differs from ${baseline.join(" ")}`);
  }
}

inspect(cargoLock, (text) => {
  const packages = parseToml(text).package;
  if (!Array.isArray(packages)) throw new Error("expected [[package]] entries");
  const required = new Set(["pavia-server", "pavia-codegen"]);
  for (const entry of packages) {
    if (typeof entry.name !== "string") throw new Error("package entry is missing its name");
    const direct = pins.has(entry.name) || required.has(entry.name);
    if (!entry.name.startsWith("pavia-") || entry.name === rootName || (!rootName && !direct)) continue;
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
  const applications = docs.filter((doc) => doc?.importers?.["."]?.dependencies);
  if (applications.length !== 1) throw new Error(`expected one root importer with ${client}`);
  const lock = applications[0];
  const dep = lock.importers["."].dependencies[client];
  const version = pinned(client) ?? dep?.version;
  const entries = Object.entries(lock.packages ?? {}).filter(([id]) => id.startsWith(`${client}@`));
  if (!dep || !versionPattern.test(version) || dep.specifier !== version || dep.version !== version ||
      entries.length !== 1 || entries[0][0] !== `${client}@${version}` || !registryResolution(entries[0][1]?.resolution)) {
    const local = entries.some(([id]) => id.startsWith(`${client}@file:`)) || dep?.version?.startsWith?.("file:");
    const detail = local ? " (found a file: dependency)" : "";
    errors.push(`${pnpmLock}: ${client} must resolve to its exact npm registry release${detail}`);
  }
});

for (const error of errors) console.error(error);
process.exitCode = errors.length ? 1 : 0;
