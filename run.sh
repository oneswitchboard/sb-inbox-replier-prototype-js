#!/usr/bin/env bash
# Spin up the spike locally. First run installs deps.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$HERE"

if [ ! -d node_modules ]; then
  npm install
fi
[ -f .env ] || cp .env.example .env

exec node --watch app/main.js
