#!/usr/bin/env bash
# Cheap regression harness for refactor work: no test suite exists, so this is
# the fast first line of defense before reaching for a live CHECKLIST.md pass.
set -euo pipefail

cd "$(dirname "$0")/.."

echo "==> Import check"
CORTEX_DATA_DIR="$(pwd)/data" uv run python -c "import cortex.web.routes; import cortex.agent" \
    && echo "    OK" \
    || { echo "    FAILED — import broke, fix before continuing"; exit 1; }

echo "==> Boot check"
docker compose up -d --build

ok=0
for i in $(seq 1 30); do
    if curl -sf http://localhost:18789/ > /dev/null 2>&1; then
        ok=1
        break
    fi
    sleep 1
done

if [ "$ok" -eq 1 ]; then
    echo "    OK — reachable at http://localhost:18789"
else
    echo "    FAILED — did not become reachable within 30s"
    echo "    docker compose logs cortex kernel sandbox --tail 50"
    exit 1
fi
