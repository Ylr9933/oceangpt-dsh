#!/bin/sh
set -eu
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo 'Install Node.js 24.22.3 or a compatible LTS version from https://nodejs.org and retry.' >&2
  exit 1
fi
exec node scripts/install.mjs
