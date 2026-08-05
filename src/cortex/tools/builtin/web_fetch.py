"""Built-in web fetch tool — wraps Ollama Cloud web fetch API.

Secrets are fetched from the vault API (never from container env vars).
"""

import json
import asyncio

import httpx

from cortex.vault import get_secret as _vault_get_secret


async def get_secret(name: str) -> str | None:
    """Fetch a secret from the vault, authorized as this built-in tool.
    No env-var fallback -- see cortex.vault's docstring for why."""
    return await _vault_get_secret(name, builtin="web_fetch")


async def run(params: dict) -> dict:
    """Fetch a web page using Ollama Cloud's web fetch API.

    Fetches the OLLAMA_TOKEN from the vault (authorized as the web_fetch
    built-in tool) and POSTs the URL to Ollama's hosted page-scraping
    endpoint. The fetch runs server-side on Ollama's infrastructure, so
    any IP/location the page reports is Ollama's egress, not the
    container's or the user's.

    Args:
        params: Dict with key:
            url (str): The URL to fetch.

    Returns:
        Dict with "title", "content", and "links" (up to 20),
        or {"error": str} on failure.
    """
    url = params.get("url", "")

    if not url:
        return {"error": "url is required"}

    api_key = await get_secret("OLLAMA_TOKEN")
    if not api_key:
        return {"error": "OLLAMA_TOKEN not set in vault. Add it in Settings > Secrets."}

    try:
        async with httpx.AsyncClient(timeout=30) as client:
            resp = await client.post(
                "https://ollama.com/api/web_fetch",
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                },
                json={"url": url},
            )
            resp.raise_for_status()
            data = resp.json()
            return {
                "title": data.get("title", ""),
                "content": data.get("content", ""),
                "links": data.get("links", [])[:20],
            }
    except httpx.HTTPStatusError as e:
        return {"error": f"Fetch failed ({e.response.status_code}): {e.response.text[:200]}"}
    except Exception as e:
        return {"error": f"Web fetch failed: {e}"}


if __name__ == "__main__":
    import sys, base64
    params = {}
    if "--params" in sys.argv:
        idx = sys.argv.index("--params")
        if idx + 1 < len(sys.argv):
            params = json.loads(base64.b64decode(sys.argv[idx + 1]).decode())
    result = asyncio.run(run(params))
    print(json.dumps(result))
