#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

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
for i in $(seq 1 30); do
    if curl -sf http://localhost:18789/ > /dev/null 2>&1; then
        admin_pwd=$(docker compose logs cortex 2>&1 | grep "admin password" | tail -1 | awk '{print $NF}')
        echo "    Cortex is running at http://localhost:18789"
        echo "    Admin password: $admin_pwd"
        break
    fi
    sleep 1
done

echo ""
echo "  Web UI:    http://localhost:18789"
echo "  Next step: log in, then Settings -> Vault -> add OLLAMA_TOKEN (the agent"
echo "             fetches it from there at runtime, not from .env)"
echo "  Logs:      docker compose logs -f cortex kernel sandbox"
echo "  Stop:      docker compose down"
