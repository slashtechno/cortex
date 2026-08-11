# Extending Cortex

Skills are how Cortex grows new abilities at runtime. The agent proposes one, you approve it on `/skills`, it's live immediately.

## Anatomy

A skill is a directory on the data volume. It needs at least one of:

| File | Purpose |
|---|---|
| `skill.py` | Python tools the agent can call |
| `SKILL.md` | Guidance text for the agent's system prompt |

## `skill.py`

```python
from cortex.agent.tools import ToolSpec

TOOLS = [
    ToolSpec(
        fn=_my_tool, name="my_tool",
        summary="One-liner for the agent's tool list.",
        description="Full description. Args: arg (type): meaning",
        capability=None,   # None = safe, always available; a string = unsafe,
                           # gated behind that approval bucket in ask mode
    )
]
```

`fn`, `name`, `summary`, `description` are required. Use `async def` for HTTP/file I/O.

Fetch secrets at call time:
```python
from cortex.agent.tools import _get_secret

async def my_tool(...) -> str:
    key = await _get_secret("MY_API_KEY")
    if not key:
        return "Error: MY_API_KEY not set. Add it in Settings → Vault."
```

## `SKILL.md`

Guidance injected into the system prompt. Frontmatter also declares
`permission: basic | ask | dangerous` (which tier can trigger this
guidance at all -- separate from a `skill.py` tool's own per-call
`capability=` gating above) and `config:`:

```
---
permission: basic
config:
  default_city: ""
---
# My Skill

Use this when [trigger]. Use $default_city as the default.
```

Read config in tool code (the skill's own name is resolved automatically, not passed in):
```python
from cortex.skills.runtime import get_config
city = get_config("default_city", "London")
```

## Complete examples

**Tool-only** — `hello_skill/skill.py`:
```python
TOOLS = [ToolSpec(fn=lambda n: f"Hello, {n}!", name="greet",
                   summary="Greet someone.", description="Args: n (str): Name.", capability=None)]
```

**With guidance + config** — `weather_skill/`:
```
weather_skill/
├── SKILL.md   # "Use this when the user asks about weather. Ask for a city if not given."
└── skill.py   # get_weather tool + get_config("default_city")
```

For security rules and gotchas, see AGENTS.md.
