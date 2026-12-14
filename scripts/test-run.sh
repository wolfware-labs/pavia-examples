#!/usr/bin/env bash
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d "${TMPDIR:-/tmp}/pavia-test-run.XXXXXX")
listener=
cases=0

cleanup() {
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
for tool in bash cat dirname node sed uname; do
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
  PATH=$bin "$BASH" "$root/run.sh" "$@" > "$work/output" 2>&1 || code=$?
  if [[ $code -ne $expected ]] || ! grep -Fq -- "$needle" "$work/output"; then
    cat "$work/output" >&2
    fail "$label expected exit $expected and [$needle], got $code"
  fi
  [[ ! -s $CARGO_LOG ]] || fail "$label unexpectedly invoked cargo"
  passed "$label"
}

expect_run "short help" 0 'Usage:' -h
expect_run "long help" 0 'Usage:' --help
expect_run "unknown argument" 2 'Usage:' --unknown
expect_run "extra argument" 2 'Usage:' --help extra
rm "$bin/uname"
printf '%s\n' '#!/usr/bin/env bash' 'echo MINGW64_NT' > "$bin/uname"
chmod +x "$bin/uname"
expect_run "unsupported system" 1 'runs on Linux and macOS; this is MINGW64_NT'
rm "$bin/uname"
ln -s "$(command -v uname)" "$bin/uname"

for port in '' +1 -1 ' 42' '42 ' 0x10 1.5 65536 000001 12345678901234567890; do
  PAVIA_DEMO_PORT=$port expect_run "invalid port [$port]" 1 "PAVIA_DEMO_PORT is \"$port\", not a port number from 0 to 65535"
done

node -e '
  const server = require("node:net").createServer();
  server.listen(0, "127.0.0.1", () => require("node:fs").writeFileSync(process.argv[1], String(server.address().port)));
' "$work/port" &
listener=$!
deadline=$((SECONDS + 10))
while [[ ! -s $work/port ]]; do
  kill -0 "$listener" 2>/dev/null || fail "test listener exited"
  [[ $SECONDS -lt $deadline ]] || fail "test listener did not bind"
  sleep 0.05
done
port=$(cat "$work/port")
PAVIA_DEMO_PORT=$port expect_run "occupied loopback port" 1 "port $port is in use"
fixture=$work/project
mkdir -p "$fixture/demo/server" "$fixture/demo/web"
cp "$root/run.sh" "$fixture/run.sh"
cp "$root/demo/server/Cargo.toml" "$fixture/demo/server/Cargo.toml"
cp "$root/demo/web/package.json" "$fixture/demo/web/package.json"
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
  cargo) echo "${CARGO_VERSION-cargo 1.96.0 (abc 2026-05-28)}" ;;
  node)
    [[ ${BROKEN_NODE:-0} == 0 ]] || exit 1
    if [[ ${1:-} == --version ]]; then echo "${NODE_VERSION-v24.0.0}"; else exec "$REAL_NODE" "$@"; fi
    ;;
  uname) echo "${TEST_OS-Linux}" ;;
  cc|xcode-select) exit "${LINKER_EXIT-0}" ;;
  pnpm) echo "${PNPM_VERSION-12.24.0}" ;;
  npx) exit 1 ;;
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

check "all prerequisites present" 0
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
for field in node packageManager; do
  "$REAL_NODE" -e '
    const fs = require("node:fs");
    const [file, field] = process.argv.slice(1);
    const pkg = JSON.parse(fs.readFileSync(file));
    if (field === "node") pkg.engines.node = "^24"; else pkg.packageManager = "pnpm@latest";
    fs.writeFileSync(file, JSON.stringify(pkg, null, 2));
  ' "$fixture/demo/web/package.json" "$field"
  check "invalid $field in manifest" 1 'demo/web/package.json' "$field"
  cp "$root/demo/web/package.json" "$fixture/demo/web/package.json"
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
printf 'test-run: %d cases passed\n' "$cases"
