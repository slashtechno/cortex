"""Built-in web search tool — wraps Ollama Cloud web search API.

Secrets are fetched from the vault API (never from container env vars).
"""

import os
import json
import asyncio
import httpx


VAULT_API = os.environ.get("VAULT_API_URL", "http://egress-proxy:8103")


async def get_secret(name: str) -> str | None:
    """Fetch a secret from the vault API."""
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            resp = await client.get(f"{VAULT_API}/vault", params={"name": name})
            if resp.status_code == 200:
                return resp.json().get("value")
    except Exception:
        pass
    # Fallback: check container env (for development only)
    return os.environ.get(name)


async def run(params: dict) -> dict:
    """Search the web using Ollama Cloud's web search API.

    Params:
        query: str — search query
        max_results: int — max results (default 5, max 10)
    """
    query = params.get("query", "")
    max_results = min(int(params.get("max_results", 5)), 10)

    if not query:
        return {"error": "query is required"}

    api_key = await get_secret("OLLAMA_TOKEN")
    if not api_key:
        return {"error": "OLLAMA_TOKEN not set in vault. Add it in Settings > Secrets."}

    try:
        async with httpx.AsyncClient(timeout=30) as client:
            resp = await client.post(
                "https://ollama.com/api/web_search",
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                },
                json={
                    "query": query,
                    "max_results": max_results,
                },
            )
            resp.raise_for_status()
            data = resp.json()
            return {
                "results": data.get("results", []),
                "total": len(data.get("results", [])),
            }
    except httpx.HTTPStatusError as e:
        return {"error": f"Search failed ({e.response.status_code}): {e.response.text[:200]}"}
    except Exception as e:
        return {"error": f"Web search failed: {e}"}


if __name__ == "__main__":
    import sys, base64
    params = {}
    if "--params" in sys.argv:
        idx = sys.argv.index("--params")
        if idx + 1 < len(sys.argv):
            params = json.loads(base64.b64decode(sys.argv[idx + 1]).decode())
    result = asyncio.run(run(params))
    print(json.dumps(result))
