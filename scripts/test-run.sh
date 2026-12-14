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
for tool in bash cat dirname node uname; do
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
printf 'test-run: %d cases passed\n' "$cases"
