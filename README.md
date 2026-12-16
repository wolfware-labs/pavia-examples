# Pavia examples

[![CI](https://github.com/wolfware-labs/pavia-examples/actions/workflows/ci.yml/badge.svg)](https://github.com/wolfware-labs/pavia-examples/actions/workflows/ci.yml)

[Pavia](https://github.com/wolfware-labs/pavia) lets a browser and a server call each other's methods and exchange messages over one connection.
This demo pairs a TypeScript page with a Rust server. Four panels show the messages behind a greeting, a stream of readings, a chat, and a call from the server.

## Supported systems

The launcher runs on Linux and macOS. Windows outside WSL is unsupported. WSL is untested.

## Prerequisites

- Rust 1.96 or newer, including Cargo and a C linker. On Debian or Ubuntu, the linker comes with the `build-essential` package. On Fedora, install `gcc`. On macOS, run `xcode-select --install` to install the command line developer tools. [Install Rust](https://rustup.rs/)
- Node.js 24 or newer with npm and npx. The launcher uses pnpm 12 if installed. Otherwise, npx downloads pnpm 12.24.0 on first use, which needs a network connection. [Install Node.js](https://nodejs.org/)

## Quick start

```sh
git clone https://github.com/wolfware-labs/pavia-examples.git
cd pavia-examples
./run.sh
```

Use `./run.sh <app>` to select an app. The four-panel app is named `demo`. Both `./run.sh demo` and `./run.sh` start it.

The first build compiles the Rust server and can take several minutes. When the terminal prints `Pavia demo: http://127.0.0.1:4173/`, open that URL in your browser. The page and its WebSocket share the printed address. Leave the terminal open while you try the panels. Press Ctrl-C there to stop both processes.

## The four panels

Each panel opens its own connection. Look for `HELLO` from the browser and `WELCOME` from the server at the top of its **Frames** list. Each new row is one message on that connection.

| Panel | Try it | Watch the frames |
| --- | --- | --- |
| Unary call | Enter `Ana` and click **Greet**. The reply reads “Hello, Ana!” Clear the name and click again to see the validation error. | The first `CALL` gets a `RESULT`. The empty name gets an `ERROR`. |
| Server stream | Click **Start** and watch the bars change. Click **Stop**. | One `CALL` starts the readings. Each reading arrives in an `ITEM`. The page sends `CANCEL` and the server ends the stream with `ERROR` and status `CANCELLED`. |
| Bidirectional stream | Type a line, click **Send**, then send a second line. Each echo shows how long the round trip took. | Both lines use the same open call. For each line, one `ITEM` goes out and another comes back. |
| Server calls and notifications | Click **Call me**, then answer **Yes**. A notification appears. Try again and answer **No**. | The page sends a `CALL` and receives a `CALL` asking for confirmation. Only **Yes** produces a `NOTIFY` from the server. |

The server waits 30 seconds for a confirmation. To change that deadline, set `PAVIA_DEMO_CONFIRM_MS` to a positive whole number of milliseconds before starting the demo.

## How a page connects

The page connects to the WebSocket at `/rt` on its own host and port. A generated client exposes the server methods as TypeScript calls. A browser module alongside `contract.ts` can greet a visitor like this.

```ts
import { connect } from "@pavia/client";
import { GreetingClient } from "./contract.js";

const url = new URL("/rt", location.href);
url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
const connection = await connect(url);
const greeting = new GreetingClient(connection);
console.log(await greeting.hello("Ana"));
```

The demo passes a wrapped `WebSocket` to `connect` so it can display the frames as they cross the connection. See `shared/web/src/panel.ts` and `shared/web/src/wire-tap.ts`.

## Repository layout

`run.sh` starts the Rust server and serves the built page with Vite. The root Cargo workspace lists the server crates, and the pnpm workspace lists the web packages. The private root package pins the web toolchain. The server registers the four panels' methods in `demo/server/src/main.rs`. The page mounts the panels in `demo/web/src/main.ts`.

| Panel or shared code | Rust server | Web page |
| --- | --- | --- |
| Unary call | `demo/server/src/greeting.rs` | `demo/web/src/greeting.ts` |
| Server stream | `demo/server/src/dashboard.rs` | `demo/web/src/dashboard.ts` |
| Bidirectional stream | `demo/server/src/chat.rs` | `demo/web/src/chat.ts` |
| Server calls and notifications | `demo/server/src/callback.rs` | `demo/web/src/callback.ts` |
| Demo page | | `demo/web/index.html` and the files `main.ts`, `name-error.ts`, and `style.css` in `demo/web/src/` |
| Shared page helpers | | `panel.ts`, `wire-tap.ts`, `frame-log.ts`, `list.ts`, and `lines.ts` in `shared/web/src/` |
| Contract | `demo/server/manifest.json` describes the registered methods | `demo/web/src/contract.ts` contains the generated client and handler types |

## Pavia versions in use

The demo pins all three Pavia packages to **0.1.1**. Cargo takes `pavia-server` and the test dependency `pavia-codegen` from crates.io. The demo and shared web packages take `@pavia/client` from npm.

To upgrade, choose the same released version for all three. Change both exact requirements in the root `Cargo.toml` and the client version in the `package.json` files under `demo/web` and `shared/web`. From the repository root, update the lockfiles and regenerate the manifest and TypeScript module.

```sh
cargo update -p pavia-server -p pavia-codegen
pnpm install
PAVIA_UPDATE_MANIFEST=1 PAVIA_UPDATE_GENERATED=1 cargo test --locked -p pavia-demo-server
```

Review `Cargo.lock` and `pnpm-lock.yaml` at the repository root and the generated files, then run the tests below. For your own app, install the matching Pavia CLI and point it at your server's manifest. To try the generator with the demo manifest, run these commands from the repository root. It writes `contract.ts` in the output directory.

```sh
cargo install pavia-cli --version 0.1.1
pavia codegen ts demo/server/manifest.json --out generated
```

## Running the tests

Start each block in the repository root. The web commands use pnpm 12.24.0.

```sh
cargo test --workspace --locked
```

The Rust tests exercise the handlers and compare the generated manifest and TypeScript module with the copies in the repository.

```sh
pnpm install --frozen-lockfile
pnpm run typecheck
pnpm run lint
pnpm test
pnpm run build
pnpm exec playwright install chromium --only-shell
pnpm --filter pavia-demo-web run e2e
```

Vitest runs the web unit tests. Playwright starts its own demo on a free port, runs 17 Chromium tests, and stops it.

```sh
bash scripts/test-run.sh
node --test scripts/check-pins.test.mjs
node scripts/check-pins.mjs
node --test scripts/check-workflow.test.mjs
node scripts/check-workflow.mjs
node --test scripts/check-proxy.test.mjs
node scripts/check-proxy.mjs
```

The shell tests exercise startup and shutdown. They require `python3` for the terminal Ctrl-C tests. Run the Node commands in a Git clone with the dependencies installed at the repository root. Each pair tests a checker and then runs it. `check-pins` reads the Git index and checks workspace membership and registry pins. `check-workflow` checks the app matrix and makes sure the `ci` job needs every other job. `check-proxy` checks that every app uses the shared proxy guard.

## Troubleshooting

| Symptom | What to do |
| --- | --- |
| Port 4173 is in use | Run `PAVIA_PORT=0 ./run.sh` to pick a free port. Open the URL it prints. You can also set a specific port from 1 to 65535. If another program takes the port while it builds, the launcher prints Vite's port error and stops without printing a URL, so rerun the command to pick a new port. |
| Rust, Cargo, or Node is too old | Run `./run.sh --check` to see which tool needs an update. Install the version listed under Prerequisites, then repeat the check. |
| The linker is missing | Install the C toolchain for your system listed under Prerequisites, then repeat the check. |
| The first build is still compiling crates | Leave it running while Cargo prints its progress. The URL appears after both the server and page are ready. |
| npx cannot download pnpm | Connect to the network for the first run, or install pnpm 12 ahead of time. A fresh clone also needs access to the Cargo and npm registries. |
| Playwright cannot find Chromium | From the repository root, repeat the browser installation command under Running the tests, then rerun the browser tests. |

## License

Choose either the [MIT License](https://github.com/wolfware-labs/pavia-examples/blob/main/LICENSE-MIT) or the [Apache License, Version 2.0](https://github.com/wolfware-labs/pavia-examples/blob/main/LICENSE-APACHE).
