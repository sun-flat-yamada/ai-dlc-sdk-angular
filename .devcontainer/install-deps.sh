#!/usr/bin/env bash
# Installs the dependencies inside the sandbox (post-create, and the dependency guard's restore).
# - The project's own: `npm ci` with the Node first on PATH (the project Node, when there is one).
# - The harness's, when they live apart in .ai-dlc/package.json (an older Angular, aidlc:install):
#   with the image's Node, which runs the harness.
set -euo pipefail
cd "$(dirname "$0")/.."

if [ -f package-lock.json ]; then
  if ! npm ci --no-audit --no-fund; then
    echo "[install-deps] npm ci failed (package-lock.json out of sync after aidlc:install?); falling back to npm install." >&2
    echo "[install-deps] Commit the updated package-lock.json so subsequent runs use strict npm ci." >&2
    npm install --no-audit --no-fund
  fi
else
  npm install --no-audit --no-fund
fi

if [ -f .ai-dlc/package.json ]; then
  (
    export PATH="${AIDLC_HARNESS_NODE_BIN:-/usr/local/bin}:${PATH}"
    if [ -f .ai-dlc/package-lock.json ]; then
      npm ci --prefix .ai-dlc --no-audit --no-fund
    else
      npm install --prefix .ai-dlc --no-audit --no-fund
    fi
  )
fi
