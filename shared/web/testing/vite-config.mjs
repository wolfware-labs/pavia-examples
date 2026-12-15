import process from "node:process";
import { URL } from "node:url";
import { defineConfig } from "vite";

const SERVER_VARIABLE = "PAVIA_DEMO_SERVER";

function serverOrigin(value) {
  if (value === undefined || value === "") {
    throw new Error(`${SERVER_VARIABLE} is not set: start the page with ./run.sh, which sets it`);
  }
  const notWebSocket = `${SERVER_VARIABLE} is ${JSON.stringify(value)}, not a ws:// URL such as ws://127.0.0.1:4000`;
  if (!URL.canParse(value)) throw new Error(notWebSocket);
  const url = new URL(value);
  if (url.protocol !== "ws:") throw new Error(notWebSocket);
  return url.origin;
}

/**
 * Forward requests from http://127.0.0.1 or http://localhost at the socket's local port.
 * Refuse every other Origin, including a missing header.
 */
export function refuseForeignOrigin({ headers, socket }) {
  const port = socket.localPort;
  if (port && (headers.origin === `http://127.0.0.1:${port}` || headers.origin === `http://localhost:${port}`)) {
    return undefined;
  }
  return false;
}

export function appViteConfig() {
  return defineConfig(({ command }) => ({
    server: command === "serve" ? {
      proxy: { "/rt": { target: serverOrigin(process.env[SERVER_VARIABLE]), ws: true, bypass: refuseForeignOrigin } },
    } : {},
  }));
}
