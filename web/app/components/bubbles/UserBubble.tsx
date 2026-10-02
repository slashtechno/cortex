import { useState } from "react";
import { CornerUpLeft, Pencil, Sparkles } from "lucide-react";
import { sessionFileUrl } from "../../lib/api.ts";
import type { MessageBubbleData, MessageOrigin } from "../../lib/chatReducer/bubbles.ts";
import { HoverAction } from "../IconButton.tsx";
import { Markdown } from "../Markdown.tsx";
import { BubbleLabel } from "./BubbleLabel.tsx";
import { EditableDraft } from "./EditableDraft.tsx";

const ORIGIN_LABEL: Record<Exclude<MessageOrigin, "user">, string> = {
  heartbeat: "Heartbeat",
  scheduled: "Scheduled routine",
  continuation: "Auto-continue",
};

export function UserBubble({ text, attachments, sessionId, seq, editable, onEdit, interrupted, origin, lateBy }: MessageBubbleData & { sessionId: string }) {
  const [drafting, setDrafting] = useState(false);

  if (origin && origin !== "user") {
    return (
      <div className="flex max-w-[80%] flex-col gap-1 self-start rounded-xl border border-border/60 bg-muted/30 px-3 py-2 text-sm text-muted-foreground">
        <BubbleLabel>
          <Sparkles className="size-3" /> {ORIGIN_LABEL[origin]}
          {lateBy && ` (${lateBy} late)`}
        </BubbleLabel>
        <Markdown>{text}</Markdown>
      </div>
    );
  }

  if (drafting) {
    return (
      <EditableDraft
        initial={text}
        onCancel={() => setDrafting(false)}
        onSubmit={(next) => {
          setDrafting(false);
          onEdit?.(seq, next);
        }}
      />
    );
  }

  return (
    <div className="group flex max-w-[80%] flex-row-reverse items-start gap-1.5 self-end">
      <div className="rounded-2xl bg-accent px-4 py-2.5 text-sm text-accent-foreground shadow-sm">
        {interrupted && (
          <div className="mb-1">
            <BubbleLabel>
              <CornerUpLeft className="size-3" /> sent mid-run
            </BubbleLabel>
          </div>
        )}
        <Markdown>{text}</Markdown>
        {attachments && attachments.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-2">
            {attachments.map((a) =>
              a.kind === "image" ? (
                <img
                  key={a.relPath}
                  src={sessionFileUrl(sessionId, a.relPath)}
                  alt={a.filename}
                  className="h-24 w-24 rounded-md border border-border object-cover"
                />
              ) : (
                <span key={a.relPath} className="rounded-md border border-border bg-background/50 px-2 py-1 text-xs text-muted-foreground">
                  {a.filename}
                </span>
              )
            )}
          </div>
        )}
      </div>
      {editable && onEdit && (
        <HoverAction label="Edit and resend" onClick={() => setDrafting(true)}>
          <Pencil className="size-3.5" />
        </HoverAction>
      )}
    </div>
  );
}
