import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath, URL } from "node:url";

export function checkFixture(t, checker, helpers, files, { installed = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), "pavia-check-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [relative, contents] of Object.entries(files)) {
    mkdirSync(dirname(join(root, relative)), { recursive: true });
    writeFileSync(join(root, relative), contents);
  }
  const script = join(root, "scripts", checker);
  mkdirSync(dirname(script));
  for (const file of [checker, ...helpers]) {
    copyFileSync(new URL(file, import.meta.url), join(root, "scripts", file));
  }
  if (installed) {
    const modules = fileURLToPath(new URL("../node_modules", import.meta.url));
    symlinkSync(modules, join(root, "node_modules"), "dir");
  }
  return {
    initGit() {
      execFileSync("git", ["init", "--quiet"], { cwd: root });
      execFileSync("git", ["add", "--", "."], { cwd: root });
    },
    track(file) {
      execFileSync("git", ["add", "--", file], { cwd: root });
    },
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
    link(target, file) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      symlinkSync(target, join(root, file), "dir");
    },
    remove(file) {
      rmSync(join(root, file));
    },
    run(cwd = root, env = {}) {
      const { status, stderr, error } = spawnSync(process.execPath, [script], {
        cwd, encoding: "utf8", env: { ...process.env, ...env },
      });
      assert.ifError(error);
      return { status, errors: stderr.trim() ? stderr.trim().split("\n") : [] };
    },
  };
}
