#!/bin/sh
# A browser for agents in this box, run as "cortex browser". Installed on first use, because it takes about 750 MB.
set -e
folder=~/.cortex/tools/browser-0.45.1
if ! command -v chromium > /dev/null; then
  echo "Installing Chromium, once for this box." >&2
  sudo apt-get update -qq >&2
  sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends chromium > /dev/null 2>&1
fi
[ -x $folder/bin/agent-browser ] ||
  npm install --silent --no-fund --no-audit -g --prefix $folder agent-browser@0.45.1 >&2
# Each session has a browser of its own, which ends with its work.
export AGENT_BROWSER_SESSION="$(grep -o 'cortex-[0-9a-f]\{8\}' /proc/self/cgroup | head -1)"
export AGENT_BROWSER_EXECUTABLE_PATH="$(command -v chromium)"
exec $folder/bin/agent-browser "$@"
