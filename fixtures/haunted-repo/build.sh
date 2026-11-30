#!/usr/bin/env bash
# Builds the haunted repo's nested git history into ./repo (default) or the given directory.
# Usage: build.sh [output-dir]
# Idempotent: removes and recreates the output directory.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
out="${1:-$here/repo}"

rm -rf "$out"
mkdir -p "$out"
cd "$out"

# Isolate from the user's and the outer repo's git config and hooks.
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
git init -q -b main .
git config commit.gpgsign false
git config core.hooksPath /dev/null

while IFS='|' read -r dir name email date msg; do
  [[ -z "${dir// }" || "$dir" == \#* ]] && continue
  cp -R "$here/history/$dir/." "$out/"
  git add -A
  GIT_AUTHOR_NAME="$name" GIT_AUTHOR_EMAIL="$email" GIT_AUTHOR_DATE="$date" \
  GIT_COMMITTER_NAME="$name" GIT_COMMITTER_EMAIL="$email" GIT_COMMITTER_DATE="$date" \
    git commit -q -m "$msg"
done < "$here/history/steps.txt"

echo "Built haunted repo at $out ($(git rev-list --count HEAD) commits)"
