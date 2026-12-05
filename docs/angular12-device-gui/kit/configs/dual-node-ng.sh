#!/usr/bin/env bash
# Runs Angular 12 CLI commands under a Node 14 / Node 16 runtime while keeping the outer
# environment (Node 22/24 for AI CLI, MCP servers, Playwright and AI-DLC harness tools) untouched.
#
# Usage:
#   bash scripts/dual-node-ng.sh build --configuration production
#   bash scripts/dual-node-ng.sh lint
#   bash scripts/dual-node-ng.sh test --watch=false --code-coverage --browsers=ChromeHeadlessCI
#   bash scripts/dual-node-ng.sh serve --port 4200
#
# Configuration (first match wins):
#   1. PROJECT_NODE_BIN=/path/to/node-v14/bin   (explicit directory containing `node` and `npm`)
#   2. /opt/project-node/bin, /opt/node-v14/bin, /opt/node-v16/bin (DevContainer / Docker pre-installed)
#   3. nvm / fnm installed Node 14 (preferred for Angular 12: ^12.14.0 || ^14.15.0) or Node 16
#   4. Fallback: current `node` with NODE_OPTIONS=--openssl-legacy-provider (Node 18/20 emergency fallback)

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${REPO_ROOT}"

resolve_project_node_bin() {
  if [[ -n "${PROJECT_NODE_BIN:-}" && -x "${PROJECT_NODE_BIN}/node" ]]; then
    printf '%s\n' "${PROJECT_NODE_BIN}"
    return 0
  fi

  for candidate in /opt/project-node/bin /opt/node-v14/bin /opt/node-v16/bin; do
    if [[ -x "${candidate}/node" ]]; then
      printf '%s\n' "${candidate}"
      return 0
    fi
  done

  if [[ -n "${NVM_DIR:-}" && -d "${NVM_DIR}/versions/node" ]]; then
    local nvm_match
    for pattern in 'v14.*' 'v16.*'; do
      nvm_match="$(find "${NVM_DIR}/versions/node" -maxdepth 1 -type d -name "${pattern}" | sort -V | tail -n 1)"
      if [[ -n "${nvm_match}" && -x "${nvm_match}/bin/node" ]]; then
        printf '%s\n' "${nvm_match}/bin"
        return 0
      fi
    done
  fi

  if [[ -d "${HOME}/.local/share/fnm/node-versions" ]]; then
    local fnm_match
    for pattern in 'v14.*' 'v16.*'; do
      fnm_match="$(find "${HOME}/.local/share/fnm/node-versions" -maxdepth 1 -type d -name "${pattern}" | sort -V | tail -n 1)"
      if [[ -n "${fnm_match}" && -x "${fnm_match}/installation/bin/node" ]]; then
        printf '%s\n' "${fnm_match}/installation/bin"
        return 0
      fi
    done
  fi

  return 1
}

if NODE_BIN_DIR="$(resolve_project_node_bin)"; then
  export PATH="${NODE_BIN_DIR}:${REPO_ROOT}/node_modules/.bin:${PATH}"
  # Ensure outer Node 22/24 flags do not leak into Node 14/16
  unset NODE_OPTIONS || true
else
  NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
  if [[ "${NODE_MAJOR}" -ge 17 ]]; then
    echo "[dual-node-ng] WARN: Node 14/16 not found (current: v$(node -v)). Applying --openssl-legacy-provider fallback." >&2
    export NODE_OPTIONS="${NODE_OPTIONS:-} --openssl-legacy-provider"
  fi
fi

if [[ ! -x "${REPO_ROOT}/node_modules/.bin/ng" ]]; then
  echo "[dual-node-ng] ERROR: ${REPO_ROOT}/node_modules/.bin/ng not found. Run npm ci under Node 14/16 first." >&2
  exit 2
fi

exec "${REPO_ROOT}/node_modules/.bin/ng" "$@"
