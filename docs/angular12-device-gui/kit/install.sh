#!/usr/bin/env bash
# install.sh — Deploys the Angular 12 device-control GUI kit (skills, prompts, config/input templates)
# into an existing Angular 12 repository without modifying src/, package.json, or angular.json.
#
# Usage:
#   bash install.sh <target-repo> [--host <name>[,<name>...]|all] [--skills-dir <dir>] [--dry-run] [--force]
#
# Options:
#   --host          Target AI coding host(s), comma-separated (default: copilot,claude)
#                   claude -> .claude/skills    copilot -> .github/skills   kiro -> .kiro/skills
#                   codex  -> .agents/skills    cursor  -> .cursor/skills   opencode -> .aidlc/skills
#                   all    -> all 6 host directories above
#   --skills-dir    Custom target-relative directory for skills (instead of --host)
#   --dry-run       Print planned file placements without writing
#   --force         Overwrite existing files (default: keep existing files)
#
# Exit codes: 0 success, 1 target/symlink failure, 2 usage error.
set -euo pipefail

KIT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
usage() {
  sed -n '2,16p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
  exit 2
}

TARGET=""
HOST="copilot,claude"
SKILLS_DIR=""
DRY_RUN=0
FORCE=0

while [ $# -gt 0 ]; do
  case "$1" in
    --host|--skills-dir)
      [ $# -ge 2 ] && [ -n "$2" ] || { echo "ERROR: $1 requires a value" >&2; usage; }
      if [ "$1" = "--host" ]; then HOST="$2"; else SKILLS_DIR="$2"; fi
      shift 2
      ;;
    --dry-run) DRY_RUN=1; shift ;;
    --force) FORCE=1; shift ;;
    -h|--help) usage ;;
    -*) echo "ERROR: unknown option: $1" >&2; usage ;;
    *)
      [ -z "$TARGET" ] || { echo "ERROR: specify only one target repository" >&2; usage; }
      TARGET="$1"
      shift
      ;;
  esac
done

[ -n "$TARGET" ] || usage
[ -d "$TARGET" ] || { echo "ERROR: target directory does not exist: $TARGET" >&2; exit 1; }
TARGET="$(cd "$TARGET" && pwd)"

skill_dirs=()
if [ -n "$SKILLS_DIR" ]; then
  case "$SKILLS_DIR" in
    /*|*..*)
      echo "ERROR: --skills-dir must be a relative path inside the target (no leading / or ..)" >&2
      exit 2
      ;;
  esac
  case "${SKILLS_DIR#./}" in
    src|src/*|node_modules|node_modules/*)
      echo "ERROR: --skills-dir must not point inside src/ or node_modules/" >&2
      exit 2
      ;;
  esac
  skill_dirs+=("${SKILLS_DIR#./}")
else
  [ "$HOST" = "all" ] && HOST="claude,copilot,kiro,codex,cursor,opencode"
  IFS=',' read -r -a hosts <<< "$HOST"
  for h in "${hosts[@]}"; do
    case "$h" in
      claude) d=".claude/skills" ;;
      copilot) d=".github/skills" ;;
      kiro) d=".kiro/skills" ;;
      codex) d=".agents/skills" ;;
      cursor) d=".cursor/skills" ;;
      opencode) d=".aidlc/skills" ;;
      *)
        echo "ERROR: unsupported --host '$h' (expected claude, copilot, kiro, codex, cursor, opencode, or all)" >&2
        exit 2
        ;;
    esac
    case " ${skill_dirs[*]-} " in
      *" $d "*) ;;
      *) skill_dirs+=("$d") ;;
    esac
  done
fi

[ -f "$TARGET/angular.json" ] || echo "WARN: $TARGET has no angular.json; verify that it is the Angular workspace root." >&2

placed=0
kept=0
refused=0
TARGET_REAL="$(cd "$TARGET" && pwd -P)"

# Ensures the nearest existing ancestor resolves inside TARGET_REAL (blocks symlink escapes).
inside_target() {
  local d="$TARGET/$(dirname "$1")"
  while [ ! -d "$d" ]; do
    d="$(dirname "$d")"
  done
  case "$(cd "$d" && pwd -P)/" in
    "$TARGET_REAL"/*) return 0 ;;
    *) return 1 ;;
  esac
}

put_file() {
  local src="$1"
  local rel="$2"
  local mode="${3:-0644}"
  local dst="$TARGET/$rel"
  if ! inside_target "$rel" || [ -L "$dst" ]; then
    echo "  refuse  $rel (symlink points outside target repository)" >&2
    refused=$((refused + 1))
    return
  fi
  if [ -e "$dst" ] && [ "$FORCE" -eq 0 ]; then
    echo "  keep    $rel (already exists; pass --force to overwrite)"
    kept=$((kept + 1))
    return
  fi
  if [ "$DRY_RUN" -eq 1 ]; then
    echo "  would   $rel"
  else
    mkdir -p "$(dirname "$dst")"
    cp "$src" "$dst"
    chmod "$mode" "$dst"
    echo "  placed  $rel"
  fi
  placed=$((placed + 1))
}

echo "Kit source: $KIT_DIR"
echo "Target:     $TARGET"

for d in "${skill_dirs[@]}"; do
  echo "Skills -> $d/"
  for f in "$KIT_DIR"/skills/*/SKILL.md; do
    name="$(basename "$(dirname "$f")")"
    put_file "$f" "$d/$name/SKILL.md"
  done
done

echo "Helper scripts & config templates -> scripts/ and .ai-dlc/ng12-kit/"
put_file "$KIT_DIR/configs/dual-node-ng.sh" "scripts/dual-node-ng.sh" "0755"
put_file "$KIT_DIR/configs/AGENTS.md" ".ai-dlc/ng12-kit/AGENTS.ng12.md"
put_file "$KIT_DIR/configs/copilot-instructions.ng12.md" ".ai-dlc/ng12-kit/copilot-instructions.ng12.md"
put_file "$KIT_DIR/configs/aidlc.config.ng12.yaml" ".ai-dlc/ng12-kit/aidlc.config.ng12.yaml"
put_file "$KIT_DIR/configs/boundary-policy.ng12.yaml" ".ai-dlc/ng12-kit/boundary-policy.ng12.yaml"
for f in "$KIT_DIR"/configs/mcp/*.json; do
  put_file "$f" ".ai-dlc/ng12-kit/mcp/$(basename "$f")"
done
for f in "$KIT_DIR"/configs/aidlc-memory/*.md; do
  put_file "$f" ".ai-dlc/ng12-kit/aidlc-memory/$(basename "$f")"
done

echo "Prompts -> .ai-dlc/prompts/"
for f in "$KIT_DIR"/prompts/*.md; do
  put_file "$f" ".ai-dlc/prompts/$(basename "$f")"
done

echo "Reference input examples -> .ai-dlc/ng12-kit/inputs-example/"
while IFS= read -r f; do
  put_file "$f" ".ai-dlc/ng12-kit/inputs-example/${f#"$KIT_DIR"/inputs-example/}"
done < <(find "$KIT_DIR/inputs-example" -type f | sort)

if [ "$DRY_RUN" -eq 1 ]; then
  echo "Dry run complete: $placed file(s) would be placed, $kept kept, $refused refused."
else
  echo "Install complete: $placed file(s) placed, $kept kept, $refused refused."
fi
[ "$refused" -eq 0 ] || exit 1
