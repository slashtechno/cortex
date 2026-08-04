"""Supervised browser automation — wraps the `agent-browser` CLI.

See cortex.browser.session for the subprocess wrapper. One named
agent-browser session per Cortex chat session, so browser state (login,
scroll position, tabs) persists across tool calls within a conversation the
same way the chat's own memory does.
"""
