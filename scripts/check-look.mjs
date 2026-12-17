import console from "node:console";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { listApps } from "./apps.mjs";

const root = join(import.meta.dirname, "..");
const shared = "shared/web/src/style.css";
const first = '@import "examples-page/style.css";';
const errors = [];

function read(app, file) {
  try {
    return readFileSync(join(root, file), "utf8");
  } catch {
    errors.push(`${app}: cannot read ${file}`);
    return undefined;
  }
}

function declarations(css) {
  return new Set(Array.from(css.matchAll(/(?<![\w-])(--[\w-]+)\s*:/g), match => match[1]));
}

function checkStyle(app, tokens) {
  const file = `${app}/web/src/style.css`;
  const css = read(app, file);
  if (css === undefined) return;
  if (css.split(/\r?\n/).find(line => line.trim()) !== first) {
    errors.push(`${app}: ${file} must start with ${first}`);
  }
  if ((css.match(/@import\b/gi) ?? []).length > 1) {
    errors.push(`${app}: ${file} must have only one @import`);
  }
  for (const name of declarations(css)) {
    if (tokens.has(name)) errors.push(`${app}: ${file} must not redeclare ${name} from ${shared}`);
  }
}

function brandMark(app, file) {
  const html = read(app, file);
  if (html === undefined) return;
  const brands = [...html.matchAll(/<([\w-]+)\b[^>]*\sclass="brand"[^>]*>/g)];
  if (brands.length !== 1) {
    errors.push(`${app}: ${file} must contain exactly one class="brand" element`);
    return undefined;
  }
  const [brand] = brands;
  const start = brand.index + brand[0].length;
  const end = html.indexOf(`</${brand[1]}>`, start);
  const content = end < 0 ? "" : html.slice(start, end);
  const svg = content.match(/<svg\b[^>]*>[\s\S]*?<\/svg>/);
  if (!svg || content.match(/<svg\b/g).length !== 1) {
    errors.push(`${app}: ${file} must contain exactly one inline SVG in the brand`);
    return undefined;
  }
  return svg[0].split("\n").map(line => line.trim()).join("\n");
}

const css = read("shared", shared);
const tokens = declarations(css ?? "");
if (css !== undefined && !tokens.size) errors.push(`shared: ${shared} must declare custom properties`);
let reference;
try {
  for (const app of listApps(root)) {
    checkStyle(app, tokens);
    const file = `${app}/web/index.html`;
    const mark = brandMark(app, file);
    if (mark === undefined) continue;
    reference ??= { file, mark };
    if (mark !== reference.mark) errors.push(`${app}: ${file} brand mark differs from ${reference.file}`);
  }
} catch (error) {
  errors.push(error.message);
}
for (const error of errors) console.error(error);
process.exitCode = errors.length ? 1 : 0;
