#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
lita_go="${LITA_GO:-go}"
if ! "$lita_go" version >/dev/null 2>&1; then
  printf '%s\n' 'A Go compiler is required. Set LITA_GO=/absolute/path/to/go.' >&2
  exit 1
fi
"$lita_go" test -buildvcs=false -count=1 ./...
