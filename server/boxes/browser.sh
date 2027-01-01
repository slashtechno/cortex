#!/bin/sh
# A browser for agents in this box, run as "cortex browser". It is agent-browser, which also sends out live pictures
# of its page: Cortex shows those, see watch.ts. Installed on first use: about 750 MB with Chromium.
version=0.45.1
folder=~/.cortex/tools/browser-$version
if ! command -v chromium > /dev/null; then
  echo "Installing Chromium, once for this box. This can take minutes." >&2
  sudo apt-get update -qq
  # Half an installation blocks every later one. With setsid, a time limit on this command does not cut it off.
  setsid --wait sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends chromium > /dev/null || exit
fi
if [ ! -x $folder/bin/agent-browser ]; then
  rm -rf ~/.cortex/tools/browser-*
  npm install --silent --no-fund --no-audit -g --prefix $folder agent-browser@$version >&2 || exit
fi

# Each session has a browser of its own, which ends with its work.
session=$(grep -o 'cortex-[0-9a-f]\{8\}' /proc/self/cgroup | head -1)
AGENT_BROWSER_SESSION=${session:-terminal}
AGENT_BROWSER_EXECUTABLE_PATH=$(command -v chromium)
AGENT_BROWSER_NO_VERSION_CHECK=1 AGENT_BROWSER_FLOW_AUTO=0 # it asks Google for news, and records what is done
export AGENT_BROWSER_SESSION AGENT_BROWSER_EXECUTABLE_PATH AGENT_BROWSER_NO_VERSION_CHECK AGENT_BROWSER_FLOW_AUTO
exec $folder/bin/agent-browser "$@"
