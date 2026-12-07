#!/bin/sh
# The image's `cortex`: `core` or `box` starts a role; anything else is a command of core's CLI, such as `cortex password show`.
case "$1" in
  core) exec bun /app/core/src/main.ts ;;
  box) exec bun /app/box/src/main.ts ;;
  *) exec bun /app/core/src/cli.ts "$@" ;;
esac
