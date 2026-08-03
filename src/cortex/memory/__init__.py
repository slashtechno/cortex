"""Memory — sessions index, facts, skills. All JSON files, no DB.

Conversation messages are stored by the LangGraph JsonCheckpointer
(see cortex.agent.checkpointer). This module keeps the session index
(titles, timestamps) used by the sidebar, plus a per-session event stream
for live tool-call polling during agent runs, and facts/skills.
"""

import json
import os
import uuid
from pathlib import Path
from datetime import datetime, timezone

_MEMORY_DIR = Path(os.environ.get("CORTEX_DATA_DIR", "/app/data")) / "memory"


# ── Sessions ──────────────────────────────────────────────────────────────────

def _sessions_dir(user: str = "default") -> Path:
    d = _MEMORY_DIR / "sessions" / user
    d.mkdir(parents=True, exist_ok=True)
    return d


def _sessions_index_path(user: str) -> Path:
    return _sessions_dir(user) / "_index.json"


def _load_sessions_index(user: str) -> dict:
    path = _sessions_index_path(user)
    if path.exists():
        return json.loads(path.read_text())
    return {}


def _save_sessions_index(user: str, index: dict) -> None:
    _sessions_index_path(user).write_text(json.dumps(index, indent=2))


def create_session(user: str, title: str = "") -> str:
    """Create a new chat session. Returns session ID (= LangGraph thread_id)."""
    session_id = uuid.uuid4().hex[:12]
    index = _load_sessions_index(user)
    index[session_id] = {
        "title": title or f"Session {len(index) + 1}",
        "created": datetime.now(timezone.utc).isoformat(),
        "updated": datetime.now(timezone.utc).isoformat(),
        "message_count": 0,
    }
    _save_sessions_index(user, index)
    return session_id


def list_sessions(user: str) -> list[dict]:
    """List all sessions for a user, most recent first."""
    index = _load_sessions_index(user)
    sessions = []
    for sid, info in index.items():
        sessions.append({"id": sid, **info})
    sessions.sort(key=lambda s: s.get("updated", ""), reverse=True)
    return sessions


def delete_session(user: str, session_id: str) -> None:
    """Delete a session and its checkpoints."""
    index = _load_sessions_index(user)
    index.pop(session_id, None)
    _save_sessions_index(user, index)
    # Remove events file
    events_file = _sessions_dir(user) / f"{session_id}.events.jsonl"
    if events_file.exists():
        events_file.unlink()
    # Remove checkpoints
    try:
        from cortex.agent.checkpointer import JsonCheckpointer
        JsonCheckpointer().delete_thread(session_id)
    except Exception:
        pass


def rename_session(user: str, session_id: str, new_title: str) -> bool:
    """Rename a session. Returns True if successful."""
    index = _load_sessions_index(user)
    if session_id in index:
        index[session_id]["title"] = new_title
        index[session_id]["updated"] = datetime.now(timezone.utc).isoformat()
        _save_sessions_index(user, index)
        return True
    return False


def touch_session(user: str, session_id: str) -> None:
    """Update a session's timestamp (called after a run)."""
    index = _load_sessions_index(user)
    if session_id in index:
        index[session_id]["updated"] = datetime.now(timezone.utc).isoformat()
        # refresh message_count from the checkpointer
        try:
            from cortex.agent.messages import count_thread_messages
            index[session_id]["message_count"] = count_thread_messages(session_id)
        except Exception:
            pass
        _save_sessions_index(user, index)


def get_session(user: str, session_id: str) -> dict | None:
    """Get a single session's metadata."""
    index = _load_sessions_index(user)
    info = index.get(session_id)
    if info is None:
        return None
    return {"id": session_id, **info}


# ── Live event stream (for polling during agent runs) ──────────────────────────

def _events_path(user: str, session_id: str) -> Path:
    return _sessions_dir(user) / f"{session_id}.events.jsonl"


def append_session_event(user: str, session_id: str, event: dict) -> None:
    """Append a tool/error event to the live event stream (polled by the UI)."""
    path = _events_path(user, session_id)
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "a") as f:
        f.write(json.dumps(event) + "\n")


def get_session_events(user: str, session_id: str, after: int = 0) -> list[dict]:
    """Read events after the given line index (for polling). Returns events + new cursor."""
    path = _events_path(user, session_id)
    if not path.exists():
        return []
    events = []
    with open(path) as f:
        for i, line in enumerate(f):
            if i < after:
                continue
            line = line.strip()
            if line:
                events.append({"_cursor": i + 1, **json.loads(line)})
    return events


def clear_session_events(user: str, session_id: str) -> None:
    """Clear the live event stream (called after a run completes)."""
    path = _events_path(user, session_id)
    if path.exists():
        path.unlink()


# ── Facts ──────────────────────────────────────────────────────────────────────

_FACTS_PATH = _MEMORY_DIR / "facts.json"


def _load_facts() -> dict:
    if _FACTS_PATH.exists():
        return json.loads(_FACTS_PATH.read_text())
    return {}


def _save_facts(facts: dict) -> None:
    _FACTS_PATH.parent.mkdir(parents=True, exist_ok=True)
    _FACTS_PATH.write_text(json.dumps(facts, indent=2))


def add_fact(user: str, fact: str, source: str = "agent") -> None:
    """Add a fact about the user."""
    facts = _load_facts()
    if user not in facts:
        facts[user] = []
    facts[user].append({
        "id": uuid.uuid4().hex[:8],
        "fact": fact,
        "source": source,
        "ts": datetime.now(timezone.utc).isoformat(),
    })
    _save_facts(facts)


def delete_fact(user: str, fact_id: str) -> bool:
    """Delete a fact by its ID. Returns True if found."""
    facts = _load_facts()
    if user not in facts:
        return False
    before = len(facts[user])
    facts[user] = [f for f in facts[user] if f.get("id") != fact_id]
    if len(facts[user]) < before:
        _save_facts(facts)
        return True
    return False


def get_facts(user: str) -> list[dict]:
    """Get all facts about a user."""
    facts = _load_facts()
    return facts.get(user, [])


def delete_skill(user: str, name: str) -> bool:
    """Delete a skill by name. Returns True if found."""
    path = _SKILLS_DIR / user / f"{name}.json"
    if path.exists():
        path.unlink()
        return True
    return False


# ── Skills ─────────────────────────────────────────────────────────────────────

_SKILLS_DIR = _MEMORY_DIR / "skills"


def save_skill(user: str, name: str, content: dict) -> None:
    """Save a learned skill."""
    d = _SKILLS_DIR / user
    d.mkdir(parents=True, exist_ok=True)
    (d / f"{name}.json").write_text(json.dumps(content, indent=2))


def get_skills(user: str) -> list[dict]:
    """Get all skills for a user."""
    d = _SKILLS_DIR / user
    if not d.exists():
        return []
    skills = []
    for f in sorted(d.glob("*.json")):
        skills.append(json.loads(f.read_text()))
    return skills