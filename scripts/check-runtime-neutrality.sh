#!/usr/bin/env bash
# Fails when packages/core imports a Node built-in outside a permitted adapter module.
#
# Core runs on Node (CLI, Action, MCP) and on Cloudflare Workers (dashboard). A single
# `node:fs` import anywhere reachable from the package entry point breaks the Workers
# bundle, and it breaks it at deploy time rather than at test time — which is why this is
# a CI gate and not a code review habit. See core requirement 12.
#
# Test files (*.test.ts, *.test-util.ts) never ship and are skipped.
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
done < <(find "$SRC" -name '*.ts' -not -name '*.test.ts' -not -name '*.test-util.ts' | sort)

# Stronger check than the grep above, when a build is present: walk the actual import graph
# from the package entry point and fail if any node: import is reachable. The grep catches a
# direct import; this catches one pulled in transitively through an innocent-looking module,
# which is how node:fs really ends up in a Workers bundle.
if [ -f "packages/core/dist/index.js" ] && command -v python3 >/dev/null 2>&1; then
  if ! reach=$(python3 - "packages/core/dist" <<'PY'
import os, re, sys
root = sys.argv[1]
seen, stack, bad = set(), ['index.js'], []
while stack:
    f = stack.pop()
    if f in seen:
        continue
    seen.add(f)
    p = os.path.join(root, f)
    if not os.path.exists(p):
        continue
    src = open(p).read()
    for m in re.findall(r"from '([^']+)'", src) + re.findall(r"import '([^']+)'", src):
        if m.startswith('node:'):
            bad.append(f"  {f} -> {m}")
        elif m.startswith('.'):
            stack.append(os.path.normpath(os.path.join(os.path.dirname(f), m)))
if bad:
    print("\n".join(sorted(set(bad))))
    sys.exit(1)
PY
  ); then
    {
      echo "A Node built-in is reachable from the packages/core entry point:"
      echo "$reach"
      echo
      echo "The entry point must not re-export a host-specific adapter. Let the host import"
      echo "providers/cache-store-node.ts (or -workers.ts) directly instead."
    } >&2
    exit 1
  fi
fi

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
