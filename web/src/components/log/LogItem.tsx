// One item of the log that is not a tool call: a message, a reply, a notice, a compaction or an error.
import { useMutation } from "@tanstack/react-query";
import { RotateCcw } from "lucide-react";
import type { TaskItem, ToolItem } from "@cortex/shared";
import { cn, HOVER_REVEAL } from "../../lib/cn.ts";
import { CopyButton } from "../CopyButton.tsx";
import { Entry } from "../Entry.tsx";
import { Button, FormError } from "../Form.tsx";
import { Markdown } from "../Markdown.tsx";
import { StatusGlyph } from "../Status.tsx";
import { Reasoning } from "../Steps.tsx";
import { UserEntry } from "../UserEntry.tsx";
import { CompactEntry, NoticeEntry } from "./Notices.tsx";

export type Retry = (seq: number, text: string) => Promise<void>;

function RetryButton({ onRetry }: { onRetry: () => Promise<void> }) {
  const retry = useMutation({ mutationFn: onRetry });
  return (
    <>
      <Button size="sm" title="Sends your last message again; replaces everything after it" disabled={retry.isPending} onClick={() => retry.mutate()}>
        <RotateCcw size={14} strokeWidth={1.75} aria-hidden /> {retry.isPending ? "Retrying" : "Retry"}
      </Button>
      <FormError error={retry.error} />
    </>
  );
}

// Below the text where it is always shown; where it shows on hover it hangs in the gap under the reply and takes no room.
const COPY_REPLY = cn(
  "-mb-2 -ml-2 [@media(hover:hover)]:absolute [@media(hover:hover)]:top-full [@media(hover:hover)]:-mt-1 [@media(hover:hover)]:mb-0 [@media(hover:hover)]:-ml-1.5 [@media(hover:hover)]:size-6",
  HOVER_REVEAL,
);

export function LogItem({
  item,
  onRetry,
  retry,
  noReply,
  folder,
  hideReasoning,
  final = true,
  onLoaded,
}: {
  item: Exclude<TaskItem, ToolItem>;
  /** Sends an edited message in place of the one shown. */
  onRetry?: Retry;
  /** Sends the last message again, after a run that failed or said nothing. */
  retry?: () => Promise<void>;
  /** The run ended on this step, which only reasoned. */
  noReply?: boolean;
  folder?: string;
  /** Steps hidden, or this reply's reasoning shown in the steps before it. */
  hideReasoning?: boolean;
  /** A reply that ends its turn, which offers Copy. */
  final?: boolean;
  /** Opens the notes and skills the task loaded. */
  onLoaded?: () => void;
}) {
  switch (item.kind) {
    case "user":
      return <UserEntry text={item.text} at={item.at} attachments={item.attachments} onRetry={onRetry && ((text) => onRetry(item.seq, text))} folder={folder} />;
    case "assistant":
      return (
        // A step that only reasoned sits close to the calls it led to.
        <Entry state="done" gap={!item.text.trim() && !noReply ? "xs" : final ? "lg" : "sm"}>
          {!hideReasoning && item.thinking?.trim() && <Reasoning text={item.thinking} />}
          {item.text.trim() && (
            <div className="group relative">
              <Markdown text={item.text} />
              {final && <CopyButton text={item.text} label="Copy reply" className={COPY_REPLY} />}
            </div>
          )}
          {noReply && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <p className="text-2 text-ink-3">No reply text</p>
              {retry && <RetryButton onRetry={retry} />}
            </div>
          )}
        </Entry>
      );
    case "notice":
      return <NoticeEntry item={item} />;
    case "compact":
      return <CompactEntry summary={item.summary} auto={item.auto} />;
    case "context":
      return (
        <Entry gap="sm">
          <button type="button" onClick={onLoaded} className="press -mx-1.5 rounded-1 px-1.5 text-left text-2 text-ink-3 pointer-coarse:min-h-8">
            Notes and skills updated
          </button>
        </Entry>
      );
    case "error":
      return (
        <Entry state="failed">
          <p className="flex items-start gap-2 text-3 text-fail">
            <StatusGlyph state="failed" className="mt-0.5 shrink-0" />
            <span className="min-w-0 wrap-anywhere">{item.text}</span>
          </p>
          {retry && (
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
              <RetryButton onRetry={retry} />
            </div>
          )}
        </Entry>
      );
  }
}
