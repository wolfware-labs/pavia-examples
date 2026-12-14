#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'USAGE'
Usage: ./run.sh [--check | -h | --help]

Start the Pavia demo. Use --check to check prerequisites.
Set PAVIA_DEMO_PORT to the page port (default 4173), or 0 for a free port.
USAGE
}

fail() {
  printf 'run.sh: %s\n' "$*" >&2
  exit 1
}

if [[ $# -gt 1 ]]; then
  usage >&2
  exit 2
fi
if [[ $# -eq 1 ]]; then
  case $1 in
    -h|--help) usage; exit 0 ;;
    --check) ;;
    *) usage >&2; exit 2 ;;
  esac
fi

system=$(uname -s)
case $system in
  Linux|Darwin) ;;
  *) fail "runs on Linux and macOS; this is $system" ;;
esac

[[ ${1:-} != --check ]] || exit 0

requested_port=${PAVIA_DEMO_PORT-4173}
if [[ ! $requested_port =~ ^[0-9]{1,5}$ ]] || (( 10#$requested_port > 65535 )); then
  fail "PAVIA_DEMO_PORT is \"$requested_port\", not a port number from 0 to 65535"
fi
requested_port=$((10#$requested_port))
port=$(node -e '
  const server = require("node:net").createServer();
  server.on("error", () => process.exitCode = 1);
  server.listen(Number(process.argv[1]), "127.0.0.1", () => {
    console.log(server.address().port);
    server.close();
  });
' "$requested_port") || fail "port $requested_port is in use; stop the program that uses it or run PAVIA_DEMO_PORT=0 ./run.sh"
