import process from "node:process";
import { fileURLToPath, URL } from "node:url";
import { defineConfig, devices } from "@playwright/test";

const START_MS = 300_000;
const TEST_TIMEOUT_MS = 60_000;
const SHUTDOWN_GRACE_MS = 5_000;
const REPOSITORY_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const LOOK_DIR = fileURLToPath(new URL("./", import.meta.url));

export function appPlaywrightConfig({ app, env }) {
  return defineConfig({
    testDir: "test",
    testMatch: "**/*.e2e.ts",
    forbidOnly: Boolean(process.env.CI),
    retries: 0,
    workers: 1,
    timeout: TEST_TIMEOUT_MS,
    reporter: "list",
    use: { trace: "retain-on-failure" },
    projects: [
      { name: "chromium", use: { ...devices["Desktop Chrome"] } },
      { name: "look", testDir: LOOK_DIR, use: { ...devices["Desktop Chrome"] } },
    ],
    webServer: {
      name: app,
      command: `./run.sh ${app}`,
      cwd: REPOSITORY_ROOT,
      env: { ...env, PAVIA_PORT: "0" },
      wait: { stdout: new RegExp(`^Pavia ${app}:\\s+(?<pavia_page_url>http://127\\.0\\.0\\.1:\\d+/)$`, "m") },
      timeout: START_MS,
      gracefulShutdown: { signal: "SIGTERM", timeout: SHUTDOWN_GRACE_MS },
      reuseExistingServer: false,
    },
  });
}
