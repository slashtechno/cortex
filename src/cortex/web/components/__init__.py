"""UI component partials — GitHub Primer dark, developer-tool aesthetic.

Design rules (see cortex/PLAN.md):
- No avatars / profile pictures / icon circles for agent or user.
- No background cards behind messages — a 2px color-coded left border + a
  short caps text label (AGENT / YOU) is the only separation.
- Tool calls are terse, log-like: tool name on top, stacked `label: value`
  lines below, duration inline with status. Monospace throughout.
- No emojis. Icons come from Bootstrap Icons (pure CSS font, no JS).

Split by concern across this package's modules (core primitives, markdown
rendering, generic form controls, chat-transcript renderers, misc
standalone renderers) -- this __init__ re-exports the same public surface
every call site outside the package already imports (`from
cortex.web.components import ...`), so the split needed zero call-site
changes.
"""

from .core import h, icon, BRAND_MARK
from .forms import btn, icon_btn, checkbox, bulk_bar, modal, empty
from .chat import message, tool_call, artifact_card
from .misc import relative_time, model_option, attachment_chip

__all__ = ["h", "icon", "BRAND_MARK", "relative_time", "message", "tool_call",
           "artifact_card", "empty", "model_option", "attachment_chip",
           "btn", "icon_btn", "checkbox", "bulk_bar", "modal"]
