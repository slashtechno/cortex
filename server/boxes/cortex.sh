#!/usr/bin/env bash
# What agents start in a box as "cortex".
if [ "${1:-}" = browser ]; then
  shift
  exec ~/.cortex/browser "$@"
fi
echo "Usage: cortex browser --help   A browser for agents." >&2
exit 1
