import { useEffect, useRef, useState } from "react";
import type { Session } from "@cortex/shared";
import { renameChat } from "../../lib/chatActions.ts";
import { onEnter } from "../../lib/keys.ts";
import { Input } from "../../components/ui/input.tsx";

/** The chat's title; click to rename. */
export function TitleEditor({ session }: { session: Session }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(session.title ?? "");
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => setDraft(session.title ?? ""), [session.title]);
  useEffect(() => {
    if (editing) inputRef.current?.select();
  }, [editing]);

  async function commit() {
    setEditing(false);
    const next = draft.trim();
    if (next && next !== session.title) await renameChat(session.id, next);
  }

  if (editing) {
    return (
      <Input
        ref={inputRef}
        value={draft}
        aria-label="Chat title"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => void commit()}
        onKeyDown={(e) => {
          onEnter(() => void commit())(e);
          if (e.key === "Escape") {
            setDraft(session.title ?? "");
            setEditing(false);
          }
        }}
        className="h-8 max-w-xs text-sm font-medium"
      />
    );
  }
  return (
    <button
      type="button"
      onClick={() => setEditing(true)}
      title="Rename"
      className="focus-ring min-w-0 truncate rounded px-1 text-left text-sm font-medium hover:bg-muted"
    >
      {session.title || "New chat"}
    </button>
  );
}
