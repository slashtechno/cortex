"""Self-improvement engine — the agent's own extension point.

Exports the public API surface of the skill system. The actual flat-file skill
store (propose / review / approve / hot-load) lives in cortex.skills.registry.
Runtime helpers a skill's own tool code can import live in cortex.skills.runtime.

A skill is the single unit for everything the agent grows for itself at runtime:
- Guidance text (SKILL.md) injected into the system prompt
- Tools (skill.py exporting TOOLS = [ToolSpec(...), ...])
- Secrets and config declared via REQUIRES or SKILL.md frontmatter

See cortex.skills.registry for the full layout and security model.
"""
