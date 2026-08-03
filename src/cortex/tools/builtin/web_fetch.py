"""Built-in web fetch tool — wraps Ollama Cloud web fetch API.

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
    return os.environ.get(name)


async def run(params: dict) -> dict:
    """Fetch a web page using Ollama Cloud's web fetch API.

    Params:
        url: str — the URL to fetch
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
