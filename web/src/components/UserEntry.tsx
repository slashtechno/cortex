// The user's message: a filled block marked `you` in the margin, its attached files as chips. Edit opens it in place; Retry replaces it and everything after.
import { useMutation } from "@tanstack/react-query";
import { FileLink } from "./FileLink.tsx";
import { useRef, useState } from "react";
import { Paperclip, Pencil } from "lucide-react";
import { splitAttached, withAttached } from "../lib/attach.ts";
import { Entry, Time } from "./Entry.tsx";
import { TaskLink } from "./TaskLink.tsx";
import { splitTaskLinks } from "../lib/taskLink.ts";
import { isSendKey, SEND_KEY } from "../lib/keys.ts";
import { errorText, iconClass } from "./Form.tsx";
import { cn, HOVER_REVEAL } from "../lib/cn.ts";
import { CopyButton } from "./CopyButton.tsx";
import { MiddleTruncate } from "./MiddleTruncate.tsx";

const chip = "inline-flex h-7 max-w-full items-center gap-1.5 rounded-1 border border-rule-strong px-2 font-mono text-1 text-ink-2";

/**
 * `attachments`: the files the message's event names; an older message names them in its text. `folder`: the task's folder, which makes each a link into Files.
 * `at`: when it was sent: in the margin from md, beside the message below it.
 */
export function UserEntry({ text: message, at, attachments, folder, onRetry }: { text: string; at?: number; attachments?: string[]; folder?: string; onRetry?: (text: string) => Promise<void> }) {
  const { text, names: inText } = splitAttached(message);
  const names = attachments?.length ? attachments : inText;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(text);
  const retryMutation = useMutation({ mutationFn: (value: string) => onRetry!(withAttached(value, inText)), onSuccess: () => setEditing(false) });
  const ref = useRef<HTMLTextAreaElement>(null);

  function retry() {
    const value = draft.trim();
    if (value && onRetry) retryMutation.mutate(value);
  }

  if (editing)
    return (
      <Entry label="you" rail={false} className="[&>div:last-child]:pb-3">
        <div className="rounded-2 border border-ink bg-raised">
          <textarea
            ref={ref}
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setEditing(false);
              if (isSendKey(e)) {
                e.preventDefault();
                retry();
              }
            }}
            aria-label="Edit message"
            className="field-sizing-content block max-h-60 min-h-[var(--row)] w-full resize-none bg-transparent px-3 py-2.5 text-4 outline-none md:text-3"
          />
          <div className="flex flex-wrap items-center gap-2 px-2 pb-2">
            <p className="min-w-0 flex-1 pl-1 text-2 text-ink-3">
              {retryMutation.error ? (
                <span role="alert" className="text-fail">
                  {errorText(retryMutation.error)}
                </span>
              ) : (
                "Replaces this message and everything after it."
              )}
            </p>
            <button type="button" onClick={() => setEditing(false)} className="press h-8 rounded-1 px-2.5 text-2 text-ink-2">
              Cancel
            </button>
            <button
              type="button"
              onClick={retry}
              aria-keyshortcuts={SEND_KEY.aria}
              title={`Retry (${SEND_KEY.label})`}
              disabled={retryMutation.isPending || !draft.trim()}
              className="h-8 rounded-1 bg-ink px-3 text-2 font-medium text-paper disabled:opacity-40"
            >
              {retryMutation.isPending ? "Retrying" : "Retry"}
            </button>
          </div>
        </div>
      </Entry>
    );

  return (
    <Entry label="you" rail={false} {...(at !== undefined ? { time: at } : {})} className="group [&>div:last-child]:pb-3">
      {/* On phones a message too wide to share its line puts the time and actions under it. */}
      <div className="flex items-start gap-1 max-md:flex-wrap">
        <div className="min-w-0 rounded-2 bg-ink-wash px-4 py-2.5">
          {text && (
            <p className="text-4 [overflow-wrap:anywhere] whitespace-pre-wrap md:text-3">
              {splitTaskLinks(text).map((part, i) =>
                "path" in part ? (
                  <TaskLink key={i} path={part.path}>
                    {part.title}
                  </TaskLink>
                ) : (
                  part.text
                ),
              )}
            </p>
          )}
          {names.length > 0 && (
            <ul aria-label="Attached files" className="flex flex-wrap gap-1.5 not-first:mt-2">
              {names.map((name, i) => (
                <li key={`${name}:${i}`} className="max-w-full">
                  {folder ? (
                    <FileLink path={`${folder}/${name}`} className={`${chip} press`}>
                      <Paperclip size={12} strokeWidth={1.75} aria-hidden className="shrink-0" /> <MiddleTruncate text={name} />
                    </FileLink>
                  ) : (
                    <span className={chip}>
                      <Paperclip size={12} strokeWidth={1.75} aria-hidden className="shrink-0" /> <MiddleTruncate text={name} />
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="flex shrink-0 items-start gap-1">
          {at !== undefined && <Time at={at} className="mt-3 shrink-0 md:hidden" />}
          {text && <CopyButton text={text} label="Copy message" className={cn("mt-1 shrink-0", HOVER_REVEAL)} />}
          {onRetry && (
            <button
              type="button"
              aria-label="Edit and retry"
              onClick={() => {
                setDraft(text);
                setEditing(true);
              }}
              className={cn(iconClass("md"), "mt-1 text-ink-3", HOVER_REVEAL)}
            >
              <Pencil size={14} strokeWidth={1.75} aria-hidden />
            </button>
          )}
        </div>
      </div>
    </Entry>
  );
}
