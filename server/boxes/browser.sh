#!/bin/sh
# A browser for agents in this box, run as "cortex browser". It is Playwright's command line, which takes a picture
# after each step here, so that the user can see what happened. Installed on first use: about 750 MB.
version=0.1.27
folder=~/.cortex/tools/browser-$version
if ! command -v chromium > /dev/null; then
  echo "Installing Chromium, once for this box." >&2
  sudo apt-get update -qq >&2
  sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends chromium > /dev/null 2>&1 || exit
fi
if [ ! -x $folder/bin/playwright-cli ]; then
  rm -rf ~/.cortex/tools/browser-*
  npm install --silent --no-fund --no-audit -g --prefix $folder @playwright/cli@$version >&2 || exit
fi

# Each session has a browser of its own, which ends with its work.
session=$(grep -o 'cortex-[0-9a-f]\{8\}' /proc/self/cgroup | head -1)
session=${BROWSER_OF:-${session:-terminal}} # Cortex names one, to look at it
seen=~/.cortex/pictures/$session
mkdir -p "$seen"
export PLAYWRIGHT_MCP_EXECUTABLE_PATH="$(command -v chromium)" PLAYWRIGHT_MCP_OUTPUT_DIR="$seen/output"
export NO_UPDATE_NOTIFIER=1
browser() { "$folder/bin/playwright-cli" -s="$session" "$@"; }

browser "$@"
code=$?
case "${1:-}" in
  '' | -* | close | snapshot | find | screenshot | list) ;; # nothing new to see
  *)
    now=$(date +%s%3N)
    if browser screenshot --filename="$seen/$now.jpg" > /dev/null 2>&1; then
      printf '%s\t%s\n' "$now" "$(echo "$*" | tr '\n\t' '  ')" >> "$seen/steps"
    fi
    ;;
esac
exit $code
