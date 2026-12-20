# Pavia examples

[![CI](https://github.com/wolfware-labs/pavia-examples/actions/workflows/ci.yml/badge.svg)](https://github.com/wolfware-labs/pavia-examples/actions/workflows/ci.yml)

[Pavia](https://github.com/wolfware-labs/pavia) lets a browser and a server call each other's methods and exchange messages over one connection.
Each example pairs a TypeScript page with a Rust server. Open the frame log to follow a call in both directions.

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

Choose an app from the repository root.

| App | Command | What to try |
| --- | --- | --- |
| [Four-panel demo](#the-four-panels) | `./run.sh demo` or `./run.sh` | Greet someone, stream readings, chat, or answer a call from the server. |
| [Protocol lab](lab/README.md) | `./run.sh lab` | Compare four call shapes, cancel a call, set a deadline, or request a typed error. |

The first build compiles the Rust server and can take several minutes. Open the URL the launcher prints, usually `http://127.0.0.1:4173/`. The page and its WebSocket share the printed address. Leave the terminal open while you try the app. Press Ctrl-C there to stop both processes. To run the lab alongside the demo, use `PAVIA_PORT=0 ./run.sh lab` in a second terminal.

## The four panels

Each panel opens its own connection. Look for `HELLO` from the browser and `WELCOME` from the server at the top of its **Frames** list. Each new row is one frame on that connection.

| Panel | Try it | Watch the frames |
| --- | --- | --- |
| Unary call | Enter `Ana` and click **Greet**. The reply reads “Hello, Ana!” Clear the name and click again to see the validation error. | The first `CALL` gets a `RESULT`. The empty name gets an `ERROR`. |
| Server stream | Click **Start** and watch the bars change. Click **Stop**. | One `CALL` starts the readings. Each reading arrives in an `ITEM`. The page sends `CANCEL` and the server ends the stream with `ERROR` and status `CANCELLED`. |
| Bidirectional stream | Type a line, click **Send**, then send a second line. Each echo shows how long the round trip took. | Both lines use the same open call. For each line, one `ITEM` goes out and another comes back. |
| Server calls and notifications | Click **Call me**, then answer **Yes**. A notification appears. Try again and answer **No**. | The page sends a `CALL` and receives a `CALL` asking for confirmation. Only **Yes** produces a `NOTIFY` from the server. |

The server waits 30 seconds for a confirmation. To change that deadline, set `PAVIA_DEMO_CONFIRM_MS` to a whole number of milliseconds from 1 through 59,000 before starting the demo. This leaves at least one second for the server to reply before the 60-second limit on `callback/request`.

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

Both apps pass a wrapped `WebSocket` to `connect` to display frames as they cross the connection. See `shared/web/src/panel.ts` and `shared/web/src/wire-tap.ts`.

## Repository layout

`run.sh` starts the Rust server and serves the built page with Vite. The root Cargo workspace lists the server crates, and the pnpm workspace lists the web packages. The private root package pins the web toolchain. Each app registers its methods in `server/src/main.rs` and starts its page in `web/src/main.ts` under the app's directory.

| App, panel, or shared code | Rust server | Web page |
| --- | --- | --- |
| Unary call | `demo/server/src/greeting.rs` | `demo/web/src/greeting.ts` |
| Server stream | `demo/server/src/dashboard.rs` | `demo/web/src/dashboard.ts` |
| Bidirectional stream | `demo/server/src/chat.rs` | `demo/web/src/chat.ts` |
| Server calls and notifications | `demo/server/src/callback.rs` | `demo/web/src/callback.ts` |
| Demo page | | `demo/web/index.html` and the files `main.ts`, `name-error.ts`, and `style.css` in `demo/web/src/` |
| Protocol lab | `lab/server/src/lab.rs` | `lab/web/index.html` and the files `lab.ts`, `captions.ts`, and `style.css` in `lab/web/src/` |
| Shared contract check | `shared/contract-check/src/lib.rs` checks both generated files for each app | |
| Shared page helpers | | `style.css`, `panel.ts`, `wire-tap.ts`, `frame-log.ts`, `list.ts`, and `lines.ts` in `shared/web/src/` |
| Contracts | `demo/server/manifest.json` and `lab/server/manifest.json` describe the registered methods | `demo/web/src/contract.ts` and `lab/web/src/contract.ts` contain the generated clients |

Both apps start their stylesheets with `@import "examples-page/style.css";`. Each app runs the shared Playwright tests in `shared/web/testing/look.e2e.ts` to check for horizontal overflow and low contrast at 320, 390, 860, and 1200 px in light and dark modes.

## Pavia versions in use

The root `Cargo.toml` pins `pavia-server` and the test dependency `pavia-codegen` from crates.io. The default catalog in `pnpm-workspace.yaml` pins `@pavia/client` from npm. Each web package uses `"@pavia/client": "catalog:"`.

To upgrade, set all three pins to the same released version in those two files. From the repository root, update the lockfiles and regenerate both apps' manifests and TypeScript modules.

```sh
cargo update -p pavia-server -p pavia-codegen
pnpm install
PAVIA_UPDATE_MANIFEST=1 PAVIA_UPDATE_GENERATED=1 cargo test --workspace --locked
```

Review `Cargo.lock` and `pnpm-lock.yaml` at the repository root and the generated files, then run the tests below. Install the matching CLI with `cargo install pavia-cli --version <the version in Cargo.toml>`. Replace the placeholder with the `pavia-server` version without its leading `=`. To generate `contract.ts` from the demo manifest, run this command from the repository root.

```sh
pavia codegen ts demo/server/manifest.json --out generated
```

## Running the tests

Start each block in the repository root. The web commands use pnpm 12.24.0.

```sh
cargo test --workspace --locked
```

The Rust tests exercise each app's server logic and compare its generated files with the copies in the repository.

```sh
pnpm install --frozen-lockfile
pnpm run typecheck
pnpm run lint
pnpm test
pnpm run build
pnpm exec playwright install chromium --only-shell
pnpm --filter pavia-demo-web run e2e
pnpm --filter pavia-lab-web run e2e
```

Vitest runs the web unit tests. Each Playwright command starts its app on a free port, runs the Chromium tests, and stops the app. The demo has 29 tests and the lab has 26.

```sh
bash scripts/test-run.sh
node --test scripts/check-pins.test.mjs
node scripts/check-pins.mjs
node --test scripts/check-workflow.test.mjs
node scripts/check-workflow.mjs
node --test scripts/check-proxy.test.mjs
node scripts/check-proxy.mjs
node --test scripts/check-look.test.mjs
node scripts/check-look.mjs
```

The shell tests exercise startup and shutdown. They require `python3` for the terminal Ctrl-C tests. Run the Node commands in a Git clone with the dependencies installed at the repository root. Each pair tests a checker and then runs it. `check-pins` reads the Git index and checks workspace membership and registry pins. `check-workflow` checks the app matrix and makes sure the `ci` job needs every other job. `check-proxy` checks that every app uses the shared proxy guard. `check-look` checks that each app imports the shared stylesheet, leaves its color tokens intact, and uses the same Pavia mark.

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
