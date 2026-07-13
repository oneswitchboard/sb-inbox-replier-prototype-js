#!/usr/bin/env bash
# Spin up the Worker locally with wrangler (Miniflare), including a local D1
# instance. First run installs deps.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$HERE"

if [ ! -d node_modules ]; then
  npm install
fi
[ -f .dev.vars ] || cp .env.example .dev.vars

exec npx wrangler dev
