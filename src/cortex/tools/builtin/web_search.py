"""Built-in web search tool — wraps Ollama Cloud web search API.

Secrets are fetched from the vault API (never from container env vars).
"""

import json
import asyncio

import httpx

from cortex.vault import get_secret as _vault_get_secret


async def get_secret(name: str) -> str | None:
    """Fetch a secret from the vault, authorized as this built-in tool.
    No env-var fallback -- see cortex.vault's docstring for why."""
    return await _vault_get_secret(name, builtin="web_search")


async def run(params: dict) -> dict:
    """Search the web using Ollama Cloud's web search API.

    Fetches the OLLAMA_TOKEN from the vault (authorized as the web_search
    built-in tool) and POSTs the query to Ollama's hosted search endpoint.
    The search runs server-side on Ollama's infrastructure, not from the
    container's network.

    Args:
        params: Dict with keys:
            query (str): The search query.
            max_results (int): Max results (default 5, max 10).

    Returns:
        Dict with "results" (list of result dicts) and "total" (count),
        or {"error": str} on failure.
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
