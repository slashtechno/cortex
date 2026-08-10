#!/usr/bin/env bash
set -euo pipefail

# scripts/bootstrap.sh operates on repo-root files (.env, docker-compose.yml),
# not scripts/ itself -- resolve to the repo root regardless of where this
# script is invoked from.
cd "$(dirname "$0")/.."

echo "==> Checking .env"
if [ ! -f .env ]; then
    cp .env.example .env
    echo "    Created .env from .env.example — fill in CORTEX_VAULT_PASSWORD"
fi

echo "==> Building and starting cortex, kernel, and sandbox"
docker compose up -d --build

# agent-browser (the browser_* tools' CLI) and its Chromium binary are
# already baked into the image at build time (see Dockerfile) -- nothing to
# install at runtime.

echo "==> Waiting for web UI..."
up=""
for i in $(seq 1 30); do
    if curl -sf http://localhost:18789/ > /dev/null 2>&1; then
        up="1"
        break
    fi
    sleep 1
done

if [ -z "$up" ]; then
    echo "    FAILED — cortex did not become reachable within 30s"
    echo "    Check: docker compose logs cortex kernel sandbox --tail 50"
    exit 1
fi

echo "    Cortex is running at http://localhost:18789"

# The "admin password" line is only ever logged once, on the very first boot
# that creates the admin account -- a second bootstrap.sh run (e.g. after a
# restart) won't find it, since the account already exists. Say so plainly
# instead of printing an empty password with no explanation.
# `|| true` on the grep: under `set -e` + `pipefail`, grep finding no match
# (the expected case on every run after the first) exits 1 and propagates
# through the pipeline, killing the whole script right here with no output
# at all -- confirmed live, this is the actual failure mode, worse than
# just an empty password.
admin_pwd=$(docker compose logs cortex 2>&1 | grep "admin password" | tail -1 | awk '{print $NF}' || true)
if [ -n "$admin_pwd" ]; then
    echo "    Admin password: $admin_pwd"
else
    echo "    Admin account already exists -- use your existing password, or set"
    echo "    CORTEX_PASSWORD_OVERRIDE in .env (see OPERATIONS.md) to force one."
fi

echo ""
echo "  Web UI:    http://localhost:18789"
echo "  Next step: log in, then Settings -> Vault -> add OLLAMA_TOKEN (the agent"
echo "             fetches it from there at runtime, not from .env)"
echo "  Logs:      docker compose logs -f cortex kernel sandbox"
echo "  Stop:      docker compose down"
