import { useState } from "react";
import { Pencil, RotateCcw } from "lucide-react";
import { rewindChat } from "../../lib/chatActions.ts";
import { ConfirmDialog } from "../ConfirmDialog.tsx";
import { HoverAction } from "../IconButton.tsx";
import { Button } from "../ui/button.tsx";
import { Textarea } from "../ui/textarea.tsx";

const NOTE = "This message and everything after it are removed from the chat. Files and commands from those turns stay.";

/** Retry and edit for one of the user's messages. A retry of an earlier message asks first, since it removes the turns after it. */
export function UserMessageTools({ sessionId, itemId, lastTurn, onEdit }: { sessionId: string; itemId: string; lastTurn: boolean; onEdit: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const retry = async () => {
    setBusy(true);
    const ok = await rewindChat(sessionId, itemId);
    setBusy(false);
    if (ok) setConfirming(false);
  };
  return (
    <>
      <div className="flex gap-0.5">
        <HoverAction label="Retry" disabled={busy} onClick={() => (lastTurn ? void retry() : setConfirming(true))}>
          <RotateCcw className="size-3.5" />
        </HoverAction>
        <HoverAction label="Edit" onClick={onEdit}>
          <Pencil className="size-3.5" />
        </HoverAction>
      </div>
      <ConfirmDialog
        open={confirming}
        title="Retry this message?"
        description={NOTE}
        confirmLabel="Retry"
        busyLabel="Retrying…"
        busy={busy}
        onConfirm={() => void retry()}
        onCancel={() => setConfirming(false)}
      />
    </>
  );
}

/** Replaces the message bubble while it is being edited. */
export function UserMessageEditor({ sessionId, itemId, initial, hasAttachments, onDone }: { sessionId: string; itemId: string; initial: string; hasAttachments: boolean; onDone: () => void }) {
  const [text, setText] = useState(initial);
  const [busy, setBusy] = useState(false);
  const empty = !text.trim() && !hasAttachments;
  const save = async () => {
    setBusy(true);
    const ok = await rewindChat(sessionId, itemId, text);
    setBusy(false);
    if (ok) onDone();
  };
  return (
    <div className="grid w-full max-w-[85%] gap-2 justify-self-end">
      <Textarea
        autoFocus
        rows={3}
        value={text}
        disabled={busy}
        aria-label="Edit message"
        className="max-h-60 min-h-20"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") onDone();
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !empty) void save();
        }}
      />
      <p className="text-xs text-muted-foreground">{NOTE}</p>
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" disabled={busy} onClick={onDone}>
          Cancel
        </Button>
        <Button size="sm" disabled={busy || empty} onClick={() => void save()}>
          {busy ? "Sending…" : "Send"}
        </Button>
      </div>
    </div>
  );
}
