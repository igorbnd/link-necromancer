#!/usr/bin/env bash
# Fails when packages/core imports a Node built-in outside a permitted adapter module.
#
# Core runs on Node (CLI, Action, MCP) and on Cloudflare Workers (dashboard). A single
# `node:fs` import anywhere reachable from the package entry point breaks the Workers
# bundle, and it breaks it at deploy time rather than at test time — which is why this is
# a CI gate and not a code review habit. See core requirement 12.
#
# Permitted: providers/*-node.ts and providers/*-workers.ts, which only their own host
# imports and which the entry point never re-exports.
set -uo pipefail

cd "$(git rev-parse --show-toplevel 2>/dev/null || echo .)" || exit 0

SRC="packages/core/src"
[ -d "$SRC" ] || exit 0

# Node built-ins that have no Workers equivalent, or whose web-standard form we require instead.
BUILTINS='fs|fs/promises|path|os|child_process|crypto|url|util|stream|buffer|http|https|net|tls|dns|zlib|worker_threads|perf_hooks|readline|events|assert|process'

findings=()

while IFS= read -r file; do
  case "$file" in
    */providers/*-node.ts|*/providers/*-workers.ts) continue ;;
  esac

  # import ... from 'node:fs' | require('node:fs') | import 'fs'
  while IFS= read -r hit; do
    [ -n "$hit" ] && findings+=("  $file:$hit")
  done < <(
    grep -nE "(from|import|require\()[[:space:]]*['\"](node:)?($BUILTINS)['\"]" "$file" 2>/dev/null |
      cut -d: -f1,2 | sed 's/:/: /'
  )

  # Globals that only exist on Node.
  while IFS= read -r hit; do
    [ -n "$hit" ] && findings+=("  $file:$hit  [Node-only global]")
  done < <(
    grep -nE '\b(Buffer\.|process\.(env|cwd|exit|argv)|__dirname|__filename)' "$file" 2>/dev/null |
      cut -d: -f1,2 | sed 's/:/: /'
  )
done < <(find "$SRC" -name '*.ts' -not -name '*.test.ts' | sort)

if [ "${#findings[@]}" -ne 0 ]; then
  {
    echo "packages/core must stay runtime-neutral (core requirement 12). Found:"
    printf '%s\n' "${findings[@]}"
    echo
    echo "Use the web-standard form instead:"
    echo "  node:crypto      -> crypto.subtle"
    echo "  Buffer           -> Uint8Array / TextEncoder / TextDecoder"
    echo "  node:url         -> URL"
    echo "  http / undici    -> fetch"
    echo "  process.env      -> pass an Env object in (see config/load.ts)"
    echo "  node:fs          -> a FileSystem or CacheStore provider, injected by the host"
    echo
    echo "Genuinely host-specific code belongs in packages/core/src/providers/<name>-node.ts"
    echo "or -workers.ts, which the package entry point must not re-export."
  } >&2
  exit 1
fi

exit 0
