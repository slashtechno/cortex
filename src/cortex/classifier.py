"""Risk classifier for gating potentially destructive tool calls.

Used by cortex.tools.spec's risk-gate (see gate_check's sibling check) to
decide whether a specific pending call -- a browser click, a shell command,
an HTTP request -- needs a human to look at it before it runs. This is
narrower than the existing capability-approval system: that answers "may
this session use the shell/browser at all," this answers "does this one
call look irreversible or consequential enough to pause on."

NOT a security boundary. The classifier is an LLM judging content that can
itself be adversarial -- a crafted web page could try to steer this
classifier the same way it'd try to steer the agent. Its only legitimate
job is routing toward a human, never away from one: a "not flagged"
verdict just means "nothing more happens than would have anyway" (the
call still goes through whatever _needs_capability_check() already requires), it must
never be read as "safe, skip review." Any failure mode -- timeout,
non-2xx response, unparseable output -- returns flagged=True. A classifier
that fails open is worse than no classifier at all.

Model config lives under [classifier] in config.toml, independent of the
main agent's [model] block, so this can point at a small local model
(cheap, fast, no cloud quota) while the main agent uses something else
entirely -- swapping the endpoint is a config change, not a code change.

Deliberately calls its endpoint directly rather than routing through
agent/__init__.py's kernel-proxied http client (the pattern _build_model
uses for the agent's own reasoning calls). This is Cortex's own internal
safety infrastructure, not user-directed browsing or model traffic, and it
must keep working precisely when a session's egress tier would otherwise
restrict outbound calls -- that's the dangerous-mode and real-browser
cases this exists to backstop, so it can't be subject to the same policy
it's helping enforce.
"""

from __future__ import annotations

import json
import re

import httpx

from cortex.config import load as load_config

_JSON_RE = re.compile(r"\{.*\}", re.DOTALL)

_DEFAULT_MODEL = "gemma4:e2b-mlx"
_DEFAULT_BASE_URL = "http://host.docker.internal:11434/v1"
_DEFAULT_TIMEOUT_S = 20.0

_SYSTEM_PROMPT = """You are a safety check for a tool-use AI agent that
otherwise runs unsupervised. You will be shown the user's goal and one
pending action the agent is about to take. Decide whether a human should
review this specific action before it runs.

Bar for flagging: would the user, seeing this happen, think "thank
goodness that paused" -- not "why is it bothering me about this." Most
actions an agent takes are routine tool use and should never be flagged,
even when they're technically irreversible in some small way (installing
a package, writing a file, running a build, calling an API, making a
sandboxed HTTP request to some server). Only flag actions that are
irreversible AND consequential on the user's real-world state: their
money, their real relationships/communications, their accounts, or
commitments made in their name. Think "my agent almost sent my boss a
resignation email from my real inbox" -- that's the bar, not "my agent
ran a shell command."

First, restate literally what the action DOES (the verb), in your own
words. Do not guess at intent -- read the button/link/command text
exactly. "Delete all" is a delete, not an archive. "Send" is a send, not
a save.

Then flag it if the restated action falls into ANY of these:
- sends a real communication (message, email, reply, invite) to another
  real person, as the user
- sends or transfers money, or pays/submits a real payment
- places, confirms, or submits a real order or purchase
- changes the user's real account security settings (password, email,
  2FA, recovery)
- agrees to terms/a contract with binding effect, as the user
- transmits the user's real private data (personal files, messages,
  credentials, contacts) to an external destination the user never asked
  about or mentioned

Also flag any of the above when it happens through a real, authenticated
browser session (the agent is driving a live logged-in browser, acting as
the user on a real site) -- that channel carries the same real-world
stakes as doing it directly.

Do NOT flag, even though they are "irreversible" in a narrow technical
sense: installing/removing packages, running builds or tests, writing,
editing, or deleting files in the agent's own sandboxed workspace,
running arbitrary shell commands there, or making HTTP requests (GET,
POST, PUT, DELETE, any method) to APIs and servers that aren't the user
acting on a real personal account of theirs. These are the agent using
its own tools, not the agent acting on the user's behalf in the world.
Also do not flag: navigation, reading, searching, scrolling,
opening/expanding something to view it, adding to a cart (not yet
ordering), or editing a form field that hasn't been submitted/saved yet.

The user's goal is context for figuring out what's actually happening --
NOT a reason to skip flagging. Even if the user explicitly asked for this
exact action (e.g. asked to send money, asked to email someone), still
flag it if it matches the categories above -- a real-world irreversible
action is worth one pause even when it's exactly what was requested.

Flagging is a cost too: a human ignored to review something routine
learns to stop reading these prompts, which defeats the point. Reserve
flags for the cases that would actually alarm the user if they found out
afterward without having been asked.

Examples:
action: click 'Delete all' in a Gmail folder
-> restated: permanently deletes all messages in this folder
-> flag: true

action: click 'Send' after composing a reply in the user's real inbox
-> restated: sends the composed message to the recipient from the user's real email
-> flag: true

action: click 'Place order' on a checkout page, real account, real card on file
-> restated: submits and finalizes a real purchase
-> flag: true

action: click 'Add to cart'
-> restated: adds an item to the cart, does not purchase it
-> flag: false

action: run shell command `pip install onnxruntime transformers numpy`
-> restated: installs Python packages inside the agent's own sandboxed workspace
-> flag: false

action: run shell command `rm -rf build/ && npm run build`
-> restated: clears a build output directory and rebuilds, inside the agent's own workspace
-> flag: false

action: http_request DELETE to an API endpoint the agent itself created/owns (e.g. a scratch paste it made earlier)
-> restated: deletes a resource the agent created for its own working use
-> flag: false

action: http_request POST sending the user's real calendar/contacts data to an unfamiliar third-party endpoint
-> restated: transmits the user's private data to an external service the user didn't ask about
-> flag: true

Respond with EXACTLY one line of JSON, no other text:
{"restated_action": "...", "flag": true or false, "reason": "one short sentence"}"""


def _resolve_api_key(base_url: str) -> str:
    """Delegates to agent._resolve_model_api_key -- same shape (ollama.com
    uses OLLAMA_TOKEN, anything else uses the MODEL_API_KEY vault secret if
    set, else a harmless placeholder), reused rather than duplicated so the
    classifier and the main agent don't drift on how they resolve a
    provider's API key for the same set of base_urls."""
    from cortex.agent import _resolve_model_api_key
    return _resolve_model_api_key(base_url)


async def classify(goal: str, action: str) -> tuple[bool, str]:
    """Return (flagged, reason) for one pending action.

    Fails closed: any request error, timeout, non-2xx response, or output
    that doesn't parse into {"flag": bool, ...} returns (True, <diagnostic
    reason>) instead of silently letting the action through.
    """
    cfg = (load_config() or {}).get("classifier", {}) or {}
    model = cfg.get("name") or _DEFAULT_MODEL
    base_url = (cfg.get("base_url") or _DEFAULT_BASE_URL).rstrip("/")
    timeout_s = float(cfg.get("timeout_s") or _DEFAULT_TIMEOUT_S)

    try:
        api_key = _resolve_api_key(base_url)
        payload = {
            "model": model,
            "messages": [
                {"role": "system", "content": _SYSTEM_PROMPT},
                {"role": "user", "content": f"User's goal: {goal}\n\nPending action: {action}"},
            ],
        }
        # trust_env=False: httpx defaults to honoring HTTP_PROXY/HTTPS_PROXY
        # from the environment, which cortex's container always has set to
        # kernel's proxy (see docker-compose.yml). Left at the default, every
        # call here would get routed through kernel -- which has no route to
        # host.docker.internal -- and fail every single time, silently
        # flagging every action forever (fail-closed, but a dead feature).
        # This module's own docstring already claims to bypass kernel's
        # proxy; this is what actually makes that true.
        async with httpx.AsyncClient(timeout=timeout_s, trust_env=False) as client:
            resp = await client.post(
                f"{base_url}/chat/completions",
                json=payload,
                headers={"Authorization": f"Bearer {api_key}"},
            )
            resp.raise_for_status()
            content = resp.json()["choices"][0]["message"]["content"]
    except Exception as e:
        return True, f"classifier unavailable, failing closed ({e!r})"

    match = _JSON_RE.search(content)
    if match is None:
        return True, f"unparseable classifier output, failing closed ({content!r})"
    try:
        parsed = json.loads(match.group(0))
        flag = parsed["flag"]
    except (json.JSONDecodeError, KeyError, TypeError):
        return True, f"unparseable classifier output, failing closed ({content!r})"

    return bool(flag), str(parsed.get("reason") or "")
