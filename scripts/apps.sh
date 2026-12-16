#!/usr/bin/env bash
apps_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)

is_app() {
  local LC_ALL=C
  [[ $1 =~ ^[a-z]+$ && -f $apps_root/$1/server/Cargo.toml && -f $apps_root/$1/web/package.json ]]
}

list_apps() {
  local folder name
  for folder in "$apps_root"/*; do
    name=${folder##*/}
    if is_app "$name"; then printf '%s\n' "$name"; fi
  done | LC_ALL=C sort
}

if [[ ${BASH_SOURCE[0]} == "$0" ]]; then list_apps; fi
