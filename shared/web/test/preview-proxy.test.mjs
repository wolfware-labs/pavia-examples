import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, get } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { createInterface } from "node:readline";
import { clearTimeout, setTimeout } from "node:timers";
import { stripVTControlCharacters } from "node:util";
import { fileURLToPath, URL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

describe("vite preview /rt upgrades", () => {
  const host = "127.0.0.1";
  const backend = createServer();
  let pagePort;
  let preview;
  let exited;
  let outDir;

  beforeAll(async () => {
    backend.on("upgrade", ({ headers }, socket) => {
      const local = [`http://127.0.0.1:${pagePort}`, `http://localhost:${pagePort}`];
      socket.end(local.includes(headers.origin)
        ? "HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n"
        : "HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n");
    });
    backend.listen(0, host);
    await once(backend, "listening");
    outDir = await mkdtemp(join(tmpdir(), "pavia-preview-test-"));
    const web = fileURLToPath(new URL("../../../demo/web/", import.meta.url));
    const env = { ...process.env, NO_COLOR: "1", PAVIA_DEMO_SERVER: `ws://${host}:${backend.address().port}` };
    delete env.FORCE_COLOR;
    const vite = fileURLToPath(new URL("bin/vite.js", import.meta.resolve("vite/package.json")));
    preview = spawn(process.execPath, [
      vite, "preview", "--host", host, "--port", "0", "--strictPort", "--outDir", outDir,
    ], {
      cwd: web,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    exited = once(preview, "exit");
    let output = "";
    for (const stream of [preview.stdout, preview.stderr]) {
      stream.setEncoding("utf8").on("data", chunk => { output += chunk; });
    }
    const lines = createInterface({ input: preview.stdout });
    const timer = setTimeout(() => lines.close(), 5000);
    try {
      for await (const line of lines) {
        const match = stripVTControlCharacters(line).match(/Local:\s+http:\/\/127\.0\.0\.1:(\d+)\//);
        if (match) {
          pagePort = Number(match[1]);
          return;
        }
      }
      const log = stripVTControlCharacters(output).trim() || "(no output)";
      throw new Error(`vite preview did not print its Local: URL within 5 seconds. Output:\n${log}`);
    } finally {
      clearTimeout(timer);
      lines.close();
    }
  });

  afterAll(async () => {
    try {
      if (preview) {
        preview.kill();
        await exited;
      }
    } finally {
      await backend[Symbol.asyncDispose]();
      if (outDir) await rm(outDir, { recursive: true, force: true });
    }
  });

  it.each([
    ["IPv4 loopback", port => `http://127.0.0.1:${port}`, 101],
    ["localhost", port => `http://localhost:${port}`, 101],
    ["missing", () => undefined, 404],
    ["foreign host", () => "http://example.com", 404],
    ["neighboring port", port => `http://127.0.0.1:${port === 65535 ? port - 1 : port + 1}`, 404],
    ["null", () => "null", 404],
    ["HTTPS", port => `https://127.0.0.1:${port}`, 404],
  ])("returns the expected status for a %s origin", async (_, originFor, expected) => {
    const origin = originFor(pagePort);
    const headers = { Connection: "Upgrade", Upgrade: "websocket" };
    if (origin !== undefined) headers.Origin = origin;
    const status = await new Promise((resolve, reject) => {
      const req = get({ host, port: pagePort, path: "/rt", headers, agent: false });
      req.setTimeout(3000, () => req.destroy(new Error("preview did not answer the upgrade")));
      req.on("error", reject);
      req.on("response", response => {
        response.resume();
        resolve(response.statusCode);
      });
      req.on("upgrade", (response, socket) => {
        socket.destroy();
        resolve(response.statusCode);
      });
    });
    expect(status).toBe(expected);
  });
});
