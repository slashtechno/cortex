#!/bin/sh
# The image's `cortex`: `core`, `box` or `all` starts a role; anything else is a command of core's CLI, such as `cortex password show`.
case "$1" in
  core) exec bun /app/core/src/main.ts ;;
  all) exec bun /app/core/src/main.ts all ;;
  box) exec bun /app/box/src/main.ts ;;
  *) exec bun /app/core/src/cli.ts "$@" ;;
esac
