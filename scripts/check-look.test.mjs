import assert from "node:assert/strict";
import test from "node:test";
import { checkFixture } from "./check-fixture.mjs";

const shared = "shared/web/src/style.css";
const css = "demo/web/src/style.css";
const html = "demo/web/index.html";
const first = '@import "examples-page/style.css";';
const mark = '<svg width="26">\n  <path d="M4 6h14" />\n</svg>';
const brand = `<div class="brand">${mark} Pavia</div>`;
const importError = `demo: ${css} must start with ${first}`;
const brandError = `demo: ${html} must contain exactly one class="brand" element`;
const svgError = `demo: ${html} must contain exactly one inline SVG in the brand`;

function fixture(t) {
  return checkFixture(t, "check-look.mjs", ["apps.sh", "apps.mjs"], {
    [shared]: ":root { --ink: black; --sent: blue; }",
    "demo/server/Cargo.toml": "",
    "demo/web/package.json": "{}",
    [css]: `\n${first}\np { color: var(--ink); --bar: red; }`,
    [html]: brand,
    "lab/server/Cargo.toml": "",
    "lab/web/package.json": "{}",
    "lab/web/src/style.css": first,
    "lab/web/index.html": brand.replaceAll("\n", "\n    "),
  });
}

test("accepts the shared import, local tokens, shared token uses and differently indented marks", t => {
  assert.deepEqual(fixture(t).run(), { status: 0, errors: [] });
});

test("accepts a class ending in a shared token before a pseudo-class", t => {
  const tree = fixture(t);
  tree.write(css, `${first}\n.panel--sent:hover { color: var(--sent); }`);
  assert.deepEqual(tree.run(), { status: 0, errors: [] });
});

for (const [label, file, message] of [
  ["app stylesheet", css, `demo: cannot read ${css}`],
  ["page", html, `demo: cannot read ${html}`],
  ["shared stylesheet", shared, `shared: cannot read ${shared}`],
]) {
  test(`reports a missing ${label}`, t => {
    const tree = fixture(t);
    tree.remove(file);
    assert.deepEqual(tree.run(), { status: 1, errors: [message] });
  });
}

for (const [label, file, replacement, error] of [
  ["a missing import", css, "body {}", importError],
  ["a late import", css, `body {}\n${first}`, importError],
  ["a single-quoted import", css, first.replaceAll('"', "'"), importError],
  ["a relative import", css, '@import "../../shared/web/src/style.css";', importError],
  ["a conditional import", css, first.replace(";", " screen;"), importError],
  ["another import", css, `${first}\n@import "extra.css";`, `demo: ${css} must have only one @import`],
  ["a shared stylesheet without tokens", shared, "body {}", `shared: ${shared} must declare custom properties`],
  ["no brand", html, mark, brandError],
  ["two brands", html, brand + brand, brandError],
  ["an SVG outside the brand", html, brand.replace(mark, "") + mark, svgError],
  ["two SVGs in the brand", html, brand.replace(mark, mark + mark), svgError],
  ["an unclosed SVG", html, brand.replace("</svg>", ""), svgError],
  ["a different mark", "lab/web/index.html", brand.replace("h14", "v14"),
    "lab: lab/web/index.html brand mark differs from demo/web/index.html"],
]) {
  test(`refuses ${label}`, t => {
    const tree = fixture(t);
    tree.write(file, replacement);
    assert.deepEqual(tree.run(), { status: 1, errors: [error] });
  });
}

test("reports each redeclared token and checks the page even if its stylesheet fails", t => {
  const tree = fixture(t);
  tree.write(css, `${first}\np { --ink: black; --sent : red; color: var(--ink); }`);
  tree.write(html, "");
  assert.deepEqual(tree.run(), {
    status: 1,
    errors: [
      `demo: ${css} must not redeclare --ink from ${shared}`,
      `demo: ${css} must not redeclare --sent from ${shared}`,
      brandError,
    ],
  });
});
