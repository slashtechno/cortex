"""Markdown -> sanitized HTML, shared by chat messages and markdown artifacts.

A hand-rolled sanitizer, not a real HTML parser -- deliberately scoped to
what the model can plausibly emit in a fenced-code/tables/nl2br Markdown
subset, not arbitrary attacker HTML."""

import re

import markdown as md_lib

_ALLOWED_TAGS = {"p", "br", "strong", "em", "code", "pre", "ul", "ol", "li", "a",
                 "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "hr",
                 "table", "thead", "tbody", "tr", "th", "td",
                 # div/span: codehilite (Pygments) wraps a fenced code block's
                 # highlighted tokens in these -- omitting them from the
                 # allowlist meant every highlight <span class="..."> got
                 # silently stripped by the tag filter below, so fenced code
                 # in chat rendered unhighlighted even though codehilite was
                 # already enabled. Both tags only ever carry a class=
                 # attribute here (Pygments never emits style=/on*=), and the
                 # on\w+= strip above still runs regardless.
                 "div", "span"}


def render_markdown(text: str) -> str:
    """Render markdown to safe HTML."""
    html = md_lib.markdown(
        text,
        # nl2br: a model's single newline (common for short line-separated
        # output like lists of facts) is otherwise not a CommonMark line
        # break at all -- it gets swallowed into one run-on paragraph. That
        # was the actual "linebreaks look broken" bug, not just a streaming
        # artifact -- reproduced even after the "done" render.
        extensions=["fenced_code", "codehilite", "tables", "nl2br"],
        output_format="html5",
    )
    html = re.sub(r'<(/?)script[^>]*>', '', html, flags=re.IGNORECASE)
    html = re.sub(r' on\w+=(?:"[^"]*"|\'[^\']*\'|[^\s>]*)', '', html, flags=re.IGNORECASE)
    html = re.sub(r'</?(\w+)[^>]*>',
                  lambda m: m.group(0) if m.group(1).lower() in _ALLOWED_TAGS else '',
                  html)
    return html
