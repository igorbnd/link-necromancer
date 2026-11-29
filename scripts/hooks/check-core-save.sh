#!/usr/bin/env bash
# PostFileSave hook for packages/core sources.
# Typechecks the package and runs the tests that import the saved file.
#
# Usage: check-core-save.sh <saved-file-path>
#
# No-ops silently until the workspace is scaffolded (core-pipeline task 1), so the
# hook can be committed now and becomes live the moment package.json lands.
set -uo pipefail

FILE="${1:-}"

cd "$(git rev-parse --show-toplevel 2>/dev/null || echo .)" || exit 0
[ -f package.json ] && [ -d node_modules ] || exit 0
command -v pnpm >/dev/null 2>&1 || exit 0

status=0

# Root tsconfig.json is the typecheck-everything project (sources plus tests). Packages
# only carry tsconfig.build.json, which is composite and so cannot take --noEmit.
if ! out=$(pnpm -s exec tsc --noEmit 2>&1); then
  {
    echo "Typecheck failed:"
    echo "$out" | tail -30
  } >&2
  status=1
fi

# Core must stay importable on Cloudflare Workers, not just Node.
if [ -n "$FILE" ] && [[ "$FILE" == packages/core/* ]]; then
  if ! out=$(./scripts/check-runtime-neutrality.sh 2>&1); then
    echo "$out" >&2
    status=1
  fi
fi

# vitest 'related' runs only the test files that import this source file.
if [ -n "$FILE" ] && [ -f "$FILE" ]; then
  if ! out=$(pnpm -s exec vitest related "$FILE" --run 2>&1); then
    {
      echo "Tests related to $FILE are failing:"
      echo "$out" | tail -40
    } >&2
    status=1
  fi
fi

exit "$status"
