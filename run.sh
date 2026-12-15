#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'USAGE'
Usage: ./run.sh [<app>] [--check | -h | --help]

Start the named app (default: demo). Use --check to check prerequisites.
Set PAVIA_DEMO_PORT to the page port (default 4173), or 0 for a free port.
USAGE
}

fail() {
  printf 'run.sh: %s\n' "$*" >&2
  exit 1
}

usage_error() {
  usage >&2
  exit 2
}

root=$(cd "$(dirname "$0")" && pwd)
select_app() {
  local LC_ALL=C
  [[ -z $app && $1 =~ ^[a-z]+$ ]] || usage_error
  [[ -f $root/$1/server/Cargo.toml && -f $root/$1/web/package.json ]] || usage_error
  app=$1
}

app=
option=
for arg in "$@"; do
  case $arg in
    -h|--help|--check)
      [[ -z $option ]] || usage_error
      option=$arg ;;
    *) select_app "$arg" ;;
  esac
done
if [[ -z $app ]]; then select_app demo; fi
case $option in -h|--help) usage; exit 0 ;; esac
package=$root/$app/web

system=$(uname -s)
case $system in
  Linux|Darwin) ;;
  *) fail "runs on Linux and macOS; this is $system" ;;
esac

if [[ $option != --check ]]; then
  requested_port=${PAVIA_DEMO_PORT-4173}
  if [[ ! $requested_port =~ ^[0-9]{1,5}$ ]] || (( 10#$requested_port > 65535 )); then
    fail "PAVIA_DEMO_PORT is \"$requested_port\", not a port number from 0 to 65535"
  fi
  requested_port=$((10#$requested_port))
fi

rust_floor=$(sed -n 's/^rust-version[[:space:]]*=[[:space:]]*"\([^"]*\)".*$/\1/p' "$root/Cargo.toml")
[[ $rust_floor =~ ^([0-9]{1,5})\.([0-9]{1,5})$ ]] || fail "Cargo.toml has an invalid rust-version: $rust_floor"
rust_major=$((10#${BASH_REMATCH[1]}))
rust_minor=$((10#${BASH_REMATCH[2]}))
installed_node_major=-1
if node_version=$(node --version 2>/dev/null) && [[ $node_version =~ ^v([0-9]{1,5})\.[0-9]+\.[0-9]+$ ]]; then
  installed_node_major=$((10#${BASH_REMATCH[1]}))
fi
if (( installed_node_major >= 0 )); then
  node_floor=$(cd "$root" && node -p '(require("./package.json").engines || {}).node') || fail "cannot read package.json engines.node"
  manager=$(cd "$root" && node -p 'require("./package.json").packageManager') || fail "cannot read package.json packageManager"
else
  node_floor=$(sed -n 's/.*"node"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$root/package.json")
  manager=$(sed -n 's/.*"packageManager"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$root/package.json")
fi
node_range='^>=([0-9]{1,5})$'
[[ $node_floor =~ $node_range ]] || fail "package.json has an invalid engines.node: $node_floor"
node_major=$((10#${BASH_REMATCH[1]}))
[[ $manager =~ ^pnpm@([0-9]{1,5})\.[0-9]+\.[0-9]+$ ]] || fail "package.json has an invalid packageManager: $manager"
pnpm_major=${BASH_REMATCH[1]}

problems=0
problem() {
  printf 'run.sh: %s\n' "$*" >&2
  problems=$((problems + 1))
}

check_rust_tool() {
  local tool=$1 version pattern
  pattern="^${tool} ([0-9]{1,5})\.([0-9]{1,5})\.[0-9]+(-(beta(\.[0-9]+)?|nightly))? [(][^()]+[)]$"
  if ! command -v "$tool" >/dev/null; then
    problem "$tool $rust_floor or newer is required; install Rust from https://rustup.rs/"
  elif ! version=$("$tool" --version 2>/dev/null) || [[ ! $version =~ $pattern ]]; then
    problem "cannot read $tool version; $rust_floor or newer is required; run rustup update stable"
  elif (( 10#${BASH_REMATCH[1]} < rust_major || (10#${BASH_REMATCH[1]} == rust_major && 10#${BASH_REMATCH[2]} < rust_minor) )); then
    problem "$version is too old; $tool $rust_floor or newer is required; run rustup update stable"
  fi
}

if ! command -v node >/dev/null; then
  problem "node $node_major or newer is required; install it from https://nodejs.org/"
elif (( installed_node_major < 0 )); then
  problem "cannot read node version; install node $node_major or newer from https://nodejs.org/"
elif (( installed_node_major < node_major )); then
  problem "node $node_version is too old; install node $node_major or newer from https://nodejs.org/"
elif [[ $option != --check ]]; then
  port=$(node -e '
    const server = require("node:net").createServer();
    server.on("error", () => process.exitCode = 1);
    server.listen(Number(process.argv[1]), "127.0.0.1", () => {
      process.stdout.write(String(server.address().port));
      server.close();
    });
  ' "$requested_port") || fail "port $requested_port is in use; stop the program that uses it or run PAVIA_DEMO_PORT=0 ./run.sh"
fi

check_rust_tool rustc
check_rust_tool cargo
if [[ $system == Darwin ]]; then
  xcode-select -p >/dev/null 2>&1 || problem "install the developer tools with xcode-select --install"
else
  cc --version >/dev/null 2>&1 || problem "install a C toolchain (Debian and Ubuntu: sudo apt install build-essential; Fedora: sudo dnf install gcc)"
fi

if pnpm_version=$(cd "$package" && pnpm --version 2>/dev/null) &&
   [[ $pnpm_version =~ ^([0-9]+)\.[0-9]+\.[0-9]+$ && ${BASH_REMATCH[1]} == "$pnpm_major" ]]; then
  pnpm_cmd=(pnpm)
elif command -v npx >/dev/null; then
  pnpm_cmd=(npx --yes "$manager")
  printf 'run.sh: using pnpm %s through npx (downloaded on the first run)\n' "${manager#pnpm@}"
else
  problem "pnpm $pnpm_major or npx is required; npm ships npx with Node"
fi

[[ $problems -eq 0 ]] || exit 1
if [[ $option == --check ]]; then
  printf 'run.sh: prerequisites met\n'
  exit 0
fi

cd "$root/$app/server"
printf 'run.sh: building the server; the first build can take minutes\n' >&2
cargo build --locked || fail "cargo build failed"

work=$(mktemp -d "${TMPDIR:-/tmp}/pavia-demo.XXXXXX")
server_pid=
preview_pid=
stop() {
  local pid
  trap - EXIT
  trap '' INT TERM
  for pid in "$preview_pid" "$server_pid"; do
    if [[ -n $pid ]]; then
      kill -- "-$pid" 2>/dev/null || true
      wait "$pid" 2>/dev/null || true
    fi
  done
  rm -rf "$work"
}
trap stop EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
ready_within=30
wait_until_ready() {
  local pid=$1 log=$2 stopped=$3 timed_out=$4 deadline=$((SECONDS + ready_within))
  shift 4
  while kill -0 "$pid" 2>/dev/null; do
    if "$@"; then return 0; fi
    if [[ $SECONDS -ge $deadline ]]; then
      cat "$log" >&2
      fail "$timed_out within $ready_within s"
    fi
    sleep 0.2
  done
  cat "$log" >&2
  fail "$stopped"
}

server_ready() {
  address=$(sed -n 's|^listening \(ws://127\.0\.0\.1:[0-9][0-9]*\)/rt$|\1|p' "$work/server.log" | head -n 1)
  [[ -n $address ]]
}

preview_ready() {
  grep -Eq "(^|[[:blank:]])Local:[[:blank:]]+http://127[.]0[.]0[.]1:${port}/$" "$work/preview.log"
}

: > "$work/server.log"
set -m
cargo run --locked > "$work/server.log" 2>&1 &
server_pid=$!
set +m
wait_until_ready "$server_pid" "$work/server.log" "the server stopped before it listened" "the server did not listen" server_ready

cd "$package"
"${pnpm_cmd[@]}" install --frozen-lockfile || fail "pnpm install failed"
"${pnpm_cmd[@]}" exec vite build --outDir "$work/dist" --emptyOutDir || fail "vite build failed"
set -m
NO_COLOR=1 PAVIA_DEMO_SERVER=$address "${pnpm_cmd[@]}" exec vite preview --outDir "$work/dist" --host 127.0.0.1 --port "$port" --strictPort > "$work/preview.log" 2>&1 &
preview_pid=$!
set +m
url=http://127.0.0.1:$port/
wait_until_ready "$preview_pid" "$work/preview.log" "vite preview stopped before it answered" "vite preview did not answer" preview_ready
printf 'Pavia %s: %s\n' "$app" "$url"
while :; do
  if ! kill -0 "$server_pid" 2>/dev/null; then
    cat "$work/server.log" >&2
    fail "the server stopped"
  fi
  if ! kill -0 "$preview_pid" 2>/dev/null; then
    cat "$work/preview.log" >&2
    fail "vite preview stopped"
  fi
  sleep 0.2
done
