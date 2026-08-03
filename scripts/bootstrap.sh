#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

echo "==> Checking .env"
if [ ! -f .env ]; then
    cp .env.example .env
    echo "    Created .env from .env.example — fill in OLLAMA_TOKEN and CORTEX_VAULT_PASSWORD"
fi

echo "==> Building and starting Cortex"
docker compose up -d --build

echo "==> Installing browser tools (agent-browser + CloakBrowser)..."
docker compose exec -T cortex sh -c "
    npm install -g agent-browser 2>/dev/null
    python -c 'from cloakbrowser.download import ensure_binary; ensure_binary()' 2>/dev/null
    echo '    agent-browser + CloakBrowser ready'
" 2>/dev/null || echo "    (browser tools will install on first use)"

echo "==> Waiting for web UI..."
for i in $(seq 1 30); do
    if curl -sf http://localhost:18789/ > /dev/null 2>&1; then
        PWD=$(docker compose logs cortex 2>&1 | grep "admin password" | tail -1 | awk '{print $NF}')
        echo "    Cortex is running at http://localhost:18789"
        echo "    Admin password: $PWD"
        break
    fi
    sleep 1
done

echo ""
echo "  Web UI:  http://localhost:18789"
echo "  Logs:    docker compose logs -f cortex"
echo "  Shell:   docker compose exec cortex bash"
echo "  Stop:    docker compose down"
