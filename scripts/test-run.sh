#!/usr/bin/env bash
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d "${TMPDIR:-/tmp}/pavia-test-run.XXXXXX")
listener=
launcher=
cases=0

cleanup() {
  local pid_file
  for pid_file in "$work/server.pid" "$work/preview.pid"; do
    [[ ! -s $pid_file ]] || kill "$(cat "$pid_file")" 2>/dev/null || true
  done
  if [[ -n $launcher ]]; then
    kill "$launcher" 2>/dev/null || true
    wait "$launcher" 2>/dev/null || true
  fi
  if [[ -n $listener ]]; then
    kill "$listener" 2>/dev/null || true
    wait "$listener" 2>/dev/null || true
  fi
  rm -rf "$work"
}
trap cleanup EXIT

fail() {
  printf 'test-run: %s\n' "$*" >&2
  exit 1
}

passed() {
  cases=$((cases + 1))
  printf 'ok %d - %s\n' "$cases" "$1"
}

[[ -x $root/run.sh ]] || fail "run.sh must be executable"
if git -C "$root" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  [[ $(git -C "$root" ls-files -s -- run.sh) == "100755 "* ]] || fail "git must record run.sh as 100755"
fi
passed "executable launcher"

bin=$work/bin
mkdir -p "$bin"
for tool in bash cat dirname grep node sed uname; do
  ln -s "$(command -v "$tool")" "$bin/$tool"
done
cat > "$bin/cargo" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$CARGO_LOG"
STUB
chmod +x "$bin/cargo"
export CARGO_LOG=$work/cargo.log

expect_run() {
  local label=$1 expected=$2 needle=$3 code=0
  shift 3
  : > "$CARGO_LOG"
  PATH=$bin "$BASH" "${test_launcher:-$root/run.sh}" "$@" > "$work/output" 2>&1 || code=$?
  if [[ $code -ne $expected ]] || ! grep -Fq -- "$needle" "$work/output"; then
    cat "$work/output" >&2
    fail "$label expected exit $expected and [$needle], got $code"
  fi
  if [[ -n ${exact_output:-} && $(cat "$work/output") != "$exact_output" ]]; then
    cat "$work/output" >&2
    fail "$label produced another diagnostic"
  fi
  [[ ! -s $CARGO_LOG ]] || fail "$label unexpectedly invoked cargo"
  passed "$label"
}

exact_output='Usage: ./run.sh [<app>] [--check | -h | --help]

Start the named app (default: demo). Use --check to check prerequisites.
Set PAVIA_PORT to the page port (default 4173), or 0 for a free port.' expect_run "short help" 0 'Usage:' -h
expect_run "long help" 0 'Usage:' --help
expect_run "unknown argument" 2 'Usage:' --unknown
expect_run "extra argument" 2 'Usage:' --help extra
expect_run "help for the demo" 0 'Usage:' demo -h
expect_run "help before the demo" 0 'Usage:' --help demo
for name in LAB lab/ ./lab ../lab '' shared target 'lab demo' $'lab\n' demo1 demo-x; do
  expect_run "invalid app [$name]" 2 'Usage:' "$name"
done
expect_run "two app names" 2 'Usage:' demo demo
expect_run "duplicate check" 2 'Usage:' --check --check
rm "$bin/uname"
printf '%s\n' '#!/usr/bin/env bash' 'echo MINGW64_NT' > "$bin/uname"
chmod +x "$bin/uname"
expect_run "unsupported system" 1 'runs on Linux and macOS; this is MINGW64_NT'
rm "$bin/uname"
ln -s "$(command -v uname)" "$bin/uname"

for port in '' +1 -1 ' 42' '42 ' 0x10 1.5 65536 000001 12345678901234567890; do
  PAVIA_PORT=$port expect_run "invalid port [$port]" 1 "PAVIA_PORT is \"$port\", not a port number from 0 to 65535"
done

occupied_port() {
  local bind_port=$1 input=$2 label=$3 deadline port
  rm -f "$work/port"
  node -e '
    const server = require("node:net").createServer();
    const requested = Number(process.argv[1]);
    const ready = port => require("node:fs").writeFileSync(process.argv[2], String(port));
    server.on("error", error => {
      if (requested && error.code === "EADDRINUSE") ready(requested);
      else throw error;
    });
    server.listen(requested, "127.0.0.1", () => ready(server.address().port));
  ' "$bind_port" "$work/port" &
  listener=$!
  deadline=$((SECONDS + 10))
  while [[ ! -s $work/port ]]; do
    kill -0 "$listener" 2>/dev/null || fail "test listener exited"
    [[ $SECONDS -lt $deadline ]] || fail "test listener did not bind"
    sleep 0.05
  done
  port=$(cat "$work/port")
  local exact_output="run.sh: port $port is in use; stop the program that uses it or run PAVIA_PORT=0 ./run.sh"
  PAVIA_PORT=${input:-$port} expect_run "$label" 1 "port $port is in use"
  kill "$listener" 2>/dev/null || true
  wait "$listener" 2>/dev/null || true
  listener=
}

occupied_port 0 '' "occupied loopback port"
occupied_port 8080 08080 "leading zero denotes a decimal port"
occupied_port 65535 65535 "highest valid port"
fixture=$work/project
mkdir -p "$fixture/partial/server" "$fixture/partial/web"
for app in demo lab DEMO é; do
  mkdir -p "$fixture/$app/server" "$fixture/$app/web"
  touch "$fixture/$app/server/Cargo.toml" "$fixture/$app/web/package.json"
done
touch "$fixture/partial/web/package.json"
mkdir "$fixture/scripts"
cp "$root/scripts/apps.sh" "$fixture/scripts/"
cp "$root/run.sh" "$fixture/run.sh"
test_locale=C.UTF-8
if locale -a | grep -Eiq '^en_US\.utf-?8$'; then test_locale=en_US.UTF-8; fi
for name in demo/ ./demo "../${fixture##*/}/demo" DEMO lab/ ./lab é; do
  LC_ALL=$test_locale test_launcher=$fixture/run.sh expect_run "refuse existing app spelling [$name]" 2 'Usage:' "$name" -h
done
listed=$(cd "$work" && LC_ALL=$test_locale "$BASH" "$fixture/scripts/apps.sh")
[[ $listed == $'demo\nlab' ]] || fail "unexpected app list [$listed]"
passed "list sorted apps from another folder"
cp "$root/Cargo.toml" "$fixture/Cargo.toml"
cp "$root/package.json" "$fixture/package.json"
export REAL_NODE
REAL_NODE=$(command -v node)
export TOOL_LOG=$work/tools.log
rm "$bin/node" "$bin/uname"
cat > "$work/tool-stub" <<'STUB'
#!/usr/bin/env bash
tool=${0##*/}
printf '%s %s\n' "$tool" "$*" >> "$TOOL_LOG"
case $tool in
  rustc) echo "${RUSTC_VERSION-rustc 1.96.0 (abc 2026-05-28)}" ;;
  cargo)
    if [[ $1 == --version ]]; then echo "${CARGO_VERSION-cargo 1.96.0 (abc 2026-05-28)}"; exit; fi
    [[ . -ef "$FIXTURE/${EXPECTED_APP:-demo}/server" && $# == 2 && $2 == --locked ]] || exit 2
    case $1 in
      build) echo 'stub cargo progress' >&2; [[ ${FAIL_STEP:-} != cargo ]] ;;
      run) exec "$REAL_NODE" "$STUB_DIR/serve.cjs" server ;;
      *) exit 2 ;;
    esac ;;
  node)
    [[ ${BROKEN_NODE:-0} == 0 ]] || exit 1
    if [[ ${FAIL_STEP:-} == preview-unready && ${2:-} == *fetch\(* ]]; then exit 0; fi
    if [[ ${1:-} == --version ]]; then echo "${NODE_VERSION-v24.0.0}"; else exec "$REAL_NODE" "$@"; fi
    ;;
  uname) echo "${TEST_OS-Linux}" ;;
  cc|xcode-select) exit "${LINKER_EXIT-0}" ;;
  pnpm|npx)
    if [[ $tool == pnpm && $1 == --version ]]; then echo "${PNPM_VERSION-12.24.0}"; exit; fi
    if [[ $tool == npx ]]; then
      [[ $1 == --yes && $2 == pnpm@12.24.0 ]] || exit 2
      shift 2
    fi
    [[ . -ef "$FIXTURE/${EXPECTED_APP:-demo}/web" ]] || exit 2
    case "$1 ${2:-} ${3:-}" in
      'install --frozen-lockfile ')
        echo 'stub pnpm install'
        if [[ ${FAIL_STEP:-} == slow-install ]]; then sleep 8; fi
        [[ $# == 2 && ${FAIL_STEP:-} != install ]] ;;
      'exec vite build')
        echo 'stub vite build'
        [[ $# == 6 && $4 == --outDir && $6 == --emptyOutDir && ${FAIL_STEP:-} != vite ]] || exit 1
        mkdir "$5" && touch "$5/index.html" ;;
      'exec vite preview')
        [[ $# == 10 && $4 == --outDir && -f $5/index.html && $6 == --host && $7 == 127.0.0.1 &&
           $8 == --port && $9 != 0 && ${10} == --strictPort ]] || exit 2
        exec "$REAL_NODE" "$STUB_DIR/serve.cjs" preview "$9" ;;
      *) exit 2 ;;
    esac ;;
esac
STUB
chmod +x "$work/tool-stub"
for tool in rustc cargo node uname cc xcode-select pnpm npx; do
  ln -sf "$work/tool-stub" "$bin/$tool"
done

check() {
  local label=$1 expected=$2 code=0 needle
  shift 2
  : > "$TOOL_LOG"
  PATH=$bin "$BASH" "$fixture/run.sh" --check > "$work/output" 2>&1 || code=$?
  if [[ $code -ne $expected ]]; then
    cat "$work/output" >&2
    fail "$label expected exit $expected, got $code"
  fi
  for needle in "$@"; do
    grep -Fq -- "$needle" "$work/output" || { cat "$work/output" >&2; fail "$label missing [$needle]"; }
  done
  if grep -Eq '^(cargo (build|run)|npx |pnpm (install|exec))' "$TOOL_LOG"; then
    fail "$label built or installed during --check"
  fi
  passed "$label"
}

for args in 'lab --check' '--check lab'; do
  read -r first second <<< "$args"
  PATH=$bin "$BASH" "$fixture/run.sh" "$first" "$second" > "$work/output" || fail "failed to check $args"
  grep -Fxq 'run.sh: prerequisites met' "$work/output" || fail "no confirmation for $args"
  passed "$args"
done
for missing in server web; do
  if [[ $missing == web ]]; then
    rm "$fixture/partial/web/package.json"
    touch "$fixture/partial/server/Cargo.toml"
  fi
  code=0
  PATH=$bin "$BASH" "$fixture/run.sh" partial --check > "$work/output" 2>&1 || code=$?
  if [[ $code != 2 ]] || ! grep -Fq 'Usage:' "$work/output"; then
    fail "accepted app missing $missing"
  fi
  passed "app missing $missing manifest"
done
check "all prerequisites present" 0
[[ $(cat "$work/output") == "run.sh: prerequisites met" ]] || fail "unexpected --check output"
grep -Fxq 'pnpm --version' "$TOOL_LOG" || fail "check must use the installed pnpm"
for tool in rustc cargo node; do
  rm "$bin/$tool"
  check "$tool missing" 1 "$tool"
  ln -s "$work/tool-stub" "$bin/$tool"
done
RUSTC_VERSION='rustc 1.95.0 (abc 2026-04-01)' check "rustc too old" 1 rustc 1.96 'rustup update stable'
CARGO_VERSION='cargo 1.95.0 (abc 2026-04-01)' check "cargo too old" 1 cargo 1.96 'rustup update stable'
NODE_VERSION=v23.15.0 check "node too old" 1 node 24 'nodejs.org'
RUSTC_VERSION='unknown' check "unreadable rustc" 1 rustc 1.96
CARGO_VERSION='unknown' check "unreadable cargo" 1 cargo 1.96
NODE_VERSION='unknown' check "unreadable node" 1 "cannot read node version" 24
BROKEN_NODE=1 CARGO_VERSION=bad check "broken node executable and unreadable cargo" 1 "cannot read node version" "cannot read cargo version"
RUSTC_VERSION='rustc 1.96.0-beta.1 (abc 2026-05-01)' check "Rust beta version" 0
RUSTC_VERSION='rustc 1.97.0-nightly (abc 2026-06-01)' check "Rust nightly version" 0

rm "$bin/cc"
check "missing Linux linker" 1 build-essential
ln -s "$work/tool-stub" "$bin/cc"
TEST_OS=Darwin LINKER_EXIT=1 check "missing macOS developer tools" 1 'xcode-select --install'
TEST_OS=Darwin check "macOS developer tools present" 0
sed 's/^rust-version = .*/rust-version = "invalid"/' "$root/Cargo.toml" > "$fixture/Cargo.toml"
check "invalid workspace rust-version" 1 "Cargo.toml has an invalid rust-version"
cp "$root/Cargo.toml" "$fixture/Cargo.toml"
for field in node packageManager; do
  "$REAL_NODE" -e '
    const fs = require("node:fs");
    const [file, field] = process.argv.slice(1);
    const pkg = JSON.parse(fs.readFileSync(file));
    if (field === "node") pkg.engines.node = "^24"; else pkg.packageManager = "pnpm@latest";
    fs.writeFileSync(file, JSON.stringify(pkg, null, 2));
  ' "$fixture/package.json" "$field"
  check "invalid $field in manifest" 1 'package.json' "$field"
  cp "$root/package.json" "$fixture/package.json"
done

fallback='using pnpm 12.24.0 through npx (downloaded on the first run)'
for version in 11.2.0 unknown; do
  PNPM_VERSION=$version check "pnpm fallback for $version" 0 "$fallback"
  [[ $(grep -Fc "$fallback" "$work/output") == 1 ]] || fail "fallback announced more than once"
done
rm "$bin/pnpm"
check "pnpm missing with npx available" 0 "$fallback"
rm "$bin/npx"
check "pnpm and npx missing" 1 'pnpm 12 or npx is required'
ln -s "$work/tool-stub" "$bin/pnpm"
ln -s "$work/tool-stub" "$bin/npx"
RUSTC_VERSION=bad NODE_VERSION=bad check "reports two broken tools together" 1 'rustc' 'node'

export FIXTURE=$fixture STUB_DIR=$work TMPDIR=$work/tmp
mkdir "$TMPDIR"
for tool in mkdir mktemp rm sleep head touch; do
  ln -s "$(command -v "$tool")" "$bin/$tool"
done
cat > "$work/serve.cjs" <<'STUB'
const fs = require("node:fs");
const http = require("node:http");
const [role, port] = process.argv.slice(2);
const dir = process.env.STUB_DIR;
if (role === "preview" && process.env.PAVIA_SERVER !== fs.readFileSync(dir + "/address", "utf8")) process.exit(2);
function printLocal(host, port) {
  const printedPort = process.env.NO_COLOR === "1" ? port : "\x1b[1m" + port + "\x1b[22m";
  console.log("  ➜  Local:   http://" + host + ":" + printedPort + "/");
}

const failure = process.env.FAIL_STEP;
if (role === "preview" && ["preview-unready", "preview-localhost", "preview-longer-port"].includes(failure)) {
  const wrongAddress = failure !== "preview-unready";
  if (wrongAddress) printLocal("localhost", port);
  if (failure === "preview-longer-port") {
    printLocal("127.0.0.1", port + "0");
    printLocal("127.0.0.1", Number(port) - 1);
  }
  setTimeout(() => {
    console.error(wrongAddress ? "stub preview exited after reporting an incorrect address" : "stub preview could not bind the port");
    process.exit(1);
  }, 1000);
  return;
}
if (role === "preview" && failure === "preview-exit") {
  console.error("Port is already in use");
  process.exit(1);
}
if (role === "preview" && failure === "slow-stop") {
  process.once("SIGTERM", () => {
    fs.writeFileSync(dir + "/preview-stopping", "");
    setTimeout(() => process.exit(0), 1000);
  });
}
if (role === "server" && failure === "server-dies") {
  const stop = dir + "/stop-server";
  const timer = setInterval(() => {
    if (!fs.existsSync(stop)) return;
    clearInterval(timer);
    console.error("stub server stopping");
    process.exit(1);
  }, 50);
}
if (role === "server" && failure === "server-exit") {
  console.error("stub server exited early");
  process.exit(1);
}
if (role === "server" && failure === "server-timeout") console.error("stub server awaiting readiness");
if (role === "preview" && failure === "preview-timeout") console.error("stub preview pending HTTP");
const server = http.createServer((req, res) => {
  if (failure !== "preview-timeout") res.end(role);
});
server.listen(Number(port || 0), "127.0.0.1", () => {
  fs.writeFileSync(dir + "/" + role + ".pid", String(process.pid));
  if (role === "server") {
    const address = "ws://127.0.0.1:" + server.address().port;
    fs.writeFileSync(dir + "/address", address);
    if (failure !== "server-timeout") console.log("listening " + address + "/rt");
  } else if (failure === "preview-timeout") {
    fs.writeFileSync(dir + "/probing", "");
  } else {
    printLocal("127.0.0.1", server.address().port);
  }
});
STUB

check_stopped() {
  local file
  for file in "$work/server.pid" "$work/preview.pid"; do
    if [[ -s $file ]]; then
      if kill -0 "$(cat "$file")" 2>/dev/null; then fail "still running: $file"; fi
      rm "$file"
    fi
  done
  [[ -z $(ls -A "$TMPDIR") ]] || fail "launcher left temporary files${1:+ after $1}"
}

set -m
start_launcher() {
  [[ ! -s $work/output ]] || fail "launcher started with output from the previous case"
  PAVIA_PORT=0 PATH=$bin "$BASH" "$fixture/run.sh" "$@" >> "$work/output" 2>&1 &
  launcher=$!
}

serve() {
  local manager=$1 signal=${2:-} deadline=$((SECONDS + 15)) url step code=0 expected
  : > "$TOOL_LOG"
  local app=${3:-demo}
  : > "$work/output"
  EXPECTED_APP=$app start_launcher ${3:+"$3"}
  while ! grep -Eq "^Pavia ${app}: http://127\.0\.0\.1:[1-9][0-9]*/$" "$work/output"; do
    if ! kill -0 "$launcher" 2>/dev/null || [[ $SECONDS -ge $deadline ]]; then
      cat "$work/output" >&2
      fail "launcher did not print a ready address through $manager"
    fi
    sleep 0.05
  done
  [[ $(ls -A "$TMPDIR") == "pavia-$app."* ]] || fail "missing temporary directory for $app"
  url=$(sed -n "s/^Pavia ${app}: //p" "$work/output")
  "$REAL_NODE" -e 'fetch(process.argv[1]).then(r => r.text()).then(t => { if (t !== "preview") process.exit(1); })' "$url" || fail "page unavailable"
  if ! grep -Fq 'minutes' "$work/output" || ! grep -Fq 'stub cargo progress' "$work/output"; then
    fail "build progress missing"
  fi
  for step in 'install --frozen-lockfile' 'exec vite build' 'exec vite preview'; do
    grep -Fq "$manager $step" "$TOOL_LOG" || fail "expected $manager $step"
  done
  if [[ ${FAIL_STEP:-} == server-dies ]]; then
    touch "$work/stop-server"
  elif [[ -z $signal ]]; then
    kill "$(cat "$work/preview.pid")"
  else
    [[ -s $work/server.pid && -s $work/preview.pid && -n $(ls -A "$TMPDIR") ]] || fail "missing running fixtures"
    kill "-$signal" "$launcher"
    if [[ ${FAIL_STEP:-} == slow-stop ]]; then
      deadline=$((SECONDS + 5))
      while [[ ! -f $work/preview-stopping ]]; do
        if ! kill -0 "$launcher" 2>/dev/null || [[ $SECONDS -ge $deadline ]]; then fail "preview did not begin shutdown"; fi
        sleep 0.05
      done
      kill -INT "$launcher" || fail "launcher exited before the second interrupt"
    fi
  fi
  deadline=$((SECONDS + 5))
  while kill -0 "$launcher" 2>/dev/null; do
    [[ $SECONDS -lt $deadline ]] || fail "launcher still running after ${signal:-child exit}"
    sleep 0.05
  done
  wait "$launcher" || code=$?
  launcher=
  if [[ -n $signal ]]; then
    case $signal in INT) expected=130 ;; TERM) expected=143 ;; esac
    [[ $code == "$expected" ]] || fail "$signal expected exit $expected, got $code"
  elif [[ ${FAIL_STEP:-} == server-dies ]]; then
    [[ $code == 1 ]] || fail "server exit expected code 1, got $code"
    grep -Fxq 'stub server stopping' "$work/output" || fail "missing server log"
    grep -Fxq 'run.sh: the server stopped' "$work/output" || fail "missing server exit diagnostic"
  else
    [[ $code == 1 ]] || fail "preview exit expected code 1, got $code"
    grep -Fxq 'run.sh: vite preview stopped' "$work/output" || fail "missing preview exit diagnostic"
  fi
  check_stopped
  passed "build and serve through $manager${signal:+ then stop on $signal}${FAIL_STEP:+ ($FAIL_STEP)}"
}

unset NO_COLOR
while IFS='|' read -r step label message log; do
  code=0
  : > "$work/output"
  FAIL_STEP=$step start_launcher
  deadline=$((SECONDS + 45))
  while kill -0 "$launcher" 2>/dev/null && ! grep -q '^Pavia demo:' "$work/output"; do
    [[ $SECONDS -lt $deadline ]] || fail "$label did not stop"
    sleep 0.1
  done
  if grep -q '^Pavia demo:' "$work/output"; then
    cat "$work/output" >&2
    fail "$label announced a URL before the preview was ready"
  fi
  wait "$launcher" || code=$?
  launcher=
  if [[ $code != 1 ]] || ! grep -Fxq "$message" "$work/output" || ! grep -Fxq "$log" "$work/output"; then
    cat "$work/output" >&2
    fail "missing $label diagnostic"
  fi
  check_stopped "$label"
  passed "$label"
done <<'CASES'
cargo|cargo build failure|run.sh: cargo build failed|stub cargo progress
install|pnpm install failure|run.sh: pnpm install failed|stub pnpm install
vite|vite build failure|run.sh: vite build failed|stub vite build
preview-localhost|ready line with localhost|run.sh: vite preview stopped before it answered|stub preview exited after reporting an incorrect address
preview-longer-port|ready line with a longer port|run.sh: vite preview stopped before it answered|stub preview exited after reporting an incorrect address
preview-unready|HTTP probe alone|run.sh: vite preview stopped before it answered|stub preview could not bind the port
preview-exit|preview-exit prints the log and stops|run.sh: vite preview stopped before it answered|Port is already in use
server-exit|server-exit prints the log and stops|run.sh: the server stopped before it listened|stub server exited early
server-timeout|server-timeout prints the log and stops|run.sh: the server did not listen within 30 s|stub server awaiting readiness
preview-timeout|preview-timeout prints the log and stops|run.sh: vite preview did not answer within 30 s|stub preview pending HTTP
CASES

printf 'Pavia demo: http://127.0.0.1:1/\n' > "$work/output"
FAIL_STEP=server-dies serve pnpm
serve pnpm
rm "$bin/pnpm"
serve 'npx --yes pnpm@12.24.0'
ln -s "$work/tool-stub" "$bin/pnpm"
for step in slow-install preview-timeout; do
  rm -f "$work/probing"
  FAIL_STEP=$step PAVIA_PORT=0 python3 - "$BASH" "$fixture/run.sh" "$bin" <<'PTY'
import errno
import os
from pathlib import Path
import pty
import select
import signal
import sys
import time

bash, script, bin_dir = sys.argv[1:]
step = os.environ["FAIL_STEP"]
directory = Path(os.environ["STUB_DIR"])
pid, terminal = pty.fork()
if pid == 0:
    os.environ["PATH"] = bin_dir
    os.execv(bash, [bash, script])

output = bytearray()
deadline = time.monotonic() + 15
sent = False
status = None
try:
    while time.monotonic() < deadline:
        if select.select([terminal], [], [], 0.02)[0]:
            try:
                output.extend(os.read(terminal, 4096))
            except OSError as error:
                if error.errno != errno.EIO:
                    raise
        done, result = os.waitpid(pid, os.WNOHANG)
        if done:
            status = os.waitstatus_to_exitcode(result)
            break
        ready = (b"stub pnpm install" in output if step == "slow-install"
                 else (directory / "preview.pid").exists() and (directory / "probing").exists())
        if ready and not sent:
            os.write(terminal, b"\x03")
            sent = True
            deadline = time.monotonic() + 5
finally:
    if status is None:
        os.kill(pid, signal.SIGKILL)
        os.waitpid(pid, 0)
    os.close(terminal)
if not sent or status != 130 or b"Pavia demo:" in output:
    sys.exit(f"terminal Ctrl-C during {step}: expected exit 130, got {status}\n{output.decode(errors='replace')}")
PTY
  check_stopped
  passed "terminal Ctrl-C during $step"
done

serve pnpm INT lab
serve pnpm INT
serve pnpm TERM
FAIL_STEP=slow-stop serve pnpm INT
printf 'test-run: %d cases passed\n' "$cases"
