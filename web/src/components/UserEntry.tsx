// The user's message: a filled block marked `you` in the margin, its attached files as chips. Edit opens it in place; sending replaces it and everything after.
import { FileLink } from "./FileLink.tsx";
import { useState } from "react";
import { Paperclip, Pencil } from "lucide-react";
import { splitAttached, withAttached } from "../lib/attach.ts";
import { STORED } from "../lib/stored.ts";
import { Composer } from "./Composer.tsx";
import { Entry, Time } from "./Entry.tsx";
import { TaskLink } from "./TaskLink.tsx";
import { splitTaskLinks } from "../lib/taskLink.ts";
import { Button, IconButton } from "./Form.tsx";
import { cn, HOVER_REVEAL } from "../lib/cn.ts";
import { CopyButton } from "./CopyButton.tsx";
import { MiddleTruncate } from "./MiddleTruncate.tsx";

const chip = "inline-flex h-7 max-w-full items-center gap-1.5 rounded-1 border border-rule-strong px-2 font-mono text-1 text-ink-2";

/** The message in place, open for editing; closing drops the changes. */
function EditMessage({ text, onSend, onClose }: { text: string; onSend: (text: string) => Promise<void>; onClose: () => void }) {
  const [id] = useState(() => crypto.randomUUID());
  return (
    <Entry label="you" rail={false} gap="md">
      <fieldset aria-label="Edit message" className="min-w-0" onKeyDown={(e) => e.key === "Escape" && !e.defaultPrevented && onClose()}>
        <Composer
          placeholder="Edit message"
          draft={STORED.edit(id, text)}
          focusKey={id}
          onSend={async (value) => {
            await onSend(value);
            onClose();
          }}
          controls={
            <>
              <p className="min-w-0 flex-1 pl-1 text-2 text-ink-3">Replaces this message and everything after it.</p>
              <Button variant="quiet" size="sm" onClick={onClose}>
                Cancel
              </Button>
            </>
          }
        />
      </fieldset>
    </Entry>
  );
}

/**
 * `attachments`: the files the message's event names; an older message names them in its text. `folder`: the task's folder, which makes each a link into Files.
 * `at`: when it was sent: in the margin from md, beside the message below it.
 */
export function UserEntry({ text: message, at, attachments, folder, onRetry }: { text: string; at?: number; attachments?: string[]; folder?: string; onRetry?: (text: string) => Promise<void> }) {
  const { text, names: inText } = splitAttached(message);
  const names = attachments?.length ? attachments : inText;
  const [editing, setEditing] = useState(false);

  if (editing && onRetry) return <EditMessage text={text} onSend={(value) => onRetry(withAttached(value, inText))} onClose={() => setEditing(false)} />;

  return (
    <Entry label="you" rail={false} time={at} gap="md" className="group">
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
          {onRetry && <IconButton icon={Pencil} label="Edit and retry" size="sm" onClick={() => setEditing(true)} className={cn("mt-1 size-8 text-ink-3", HOVER_REVEAL)} />}
        </div>
      </div>
    </Entry>
  );
}
