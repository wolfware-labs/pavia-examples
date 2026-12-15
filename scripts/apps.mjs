import { spawnSync } from "node:child_process";
import { join } from "node:path";

export function listApps(root) {
  const result = spawnSync("bash", [join(root, "scripts/apps.sh")], { encoding: "utf8" });
  if (result.error) throw result.error;
  if (result.signal) throw new Error(`apps.sh stopped on ${result.signal}`);
  if (result.status !== 0) throw new Error(`apps.sh exited with status ${result.status}`);
  const output = result.stdout.trimEnd();
  if (!output) throw new Error("apps.sh returned an empty list");
  return output.split("\n");
}
