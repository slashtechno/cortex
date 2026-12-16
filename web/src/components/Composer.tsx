// The message box. Input is kept until the server accepts it, and every failure is shown beside it.
import { useMutation } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState, type ClipboardEvent, type DragEvent, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { ArrowUp, Paperclip, Square, X } from "lucide-react";
import { MAX_MESSAGE, type TaskHit } from "@cortex/shared";
import { cn } from "../lib/cn.ts";
import { insertTaskLink, mentionAt } from "../lib/taskLink.ts";
import { useListNav } from "../lib/listNav.ts";
import { useTaskSearch } from "../lib/search.ts";
import { STORED, readStored, writeStored } from "../lib/stored.ts";
import { TaskHits, hitId } from "./TaskHits.tsx";
import { FormError } from "./Form.tsx";
import { MiddleTruncate } from "./MiddleTruncate.tsx";

export const STOP_RUN_HINT = "Stops this run. Background jobs and schedules keep going.";

/** A file chip; an image shows a thumbnail. */
function FileChip({ file, onRemove }: { file: File; onRemove: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!file.type.startsWith("image/")) return;
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  return (
    <li className="inline-flex h-7 max-w-full min-w-0 items-center gap-1 rounded-1 border border-rule pr-0.5 pl-0.5 font-mono text-1 text-ink-2">
      {url ? <img src={url} alt="" className="size-6 shrink-0 rounded-[2px] object-cover" /> : <span className="w-1.5 shrink-0" />}
      <MiddleTruncate text={file.name} />
      <button type="button" aria-label={`Remove ${file.name}`} onClick={onRemove} className="press inline-flex size-6 shrink-0 items-center justify-center rounded-1 text-ink-3">
        <X size={14} strokeWidth={1.75} aria-hidden />
      </button>
    </li>
  );
}

const hasFiles = (d: DataTransfer) => d.types.includes("Files");

/** The tasks an @ in the box finds, above the box; picking one is the box's Enter or a click. */
function MentionPicker({
  id,
  query,
  hits,
  pending,
  active,
  onActive,
  onPick,
}: {
  id: string;
  query: string;
  hits: TaskHit[];
  pending: boolean;
  active: number;
  onActive: (i: number) => void;
  onPick: (h: TaskHit) => void;
}) {
  return (
    <div className="absolute inset-x-0 bottom-full z-20 mb-2 max-h-[min(20rem,50dvh)] overflow-y-auto overscroll-contain rounded-2 border border-rule-strong bg-raised p-1.5 shadow-float">
      {hits.length ? (
        <TaskHits id={id} hits={hits} active={active} onActive={onActive} onPick={onPick} />
      ) : (
        <p className="px-2.5 py-2 text-2 text-ink-3">{!query.trim() ? "Type to find a task to reference" : pending ? "Searching" : "No task matches"}</p>
      )}
    </div>
  );
}

/** A pasted text longer than this attaches as a file: a long log or document reads better as a file opened on demand, and never meets the message limit. */
const PASTE_AS_FILE = 10_000;

/** "pasted-153012.txt": named by the time, so two pastes in one message stay apart. */
const pastedName = () => `pasted-${new Date().toTimeString().slice(0, 8).replaceAll(":", "")}.txt`;

/**
 * `focusKey`: focuses the box each time it changes. `fill`: puts its text in the box each time its key changes. `attach`: files can be sent with the message, picked, pasted or dropped.
 * `taskId`: the task the box writes to, which @ does not offer. `draft`: unsent text is kept for this tab under this name until it is sent.
 */
export function Composer(o: {
  placeholder: string;
  running?: boolean;
  onSend: (text: string, files: File[]) => Promise<void>;
  onStop?: () => void;
  autoFocus?: boolean;
  focusKey?: string;
  fill?: { text: string; key: number };
  attach?: boolean;
  taskId?: string;
  draft?: string;
  /** Beside the attach button: the task's mode and model. */
  controls?: ReactNode;
}) {
  const draft = o.draft === undefined ? null : STORED.draft(o.draft);
  const [text, setTextState] = useState(() => (draft ? readStored(draft) : ""));
  const setText = (t: string) => {
    setTextState(t);
    if (draft) writeStored(draft, t);
  };
  const [files, setFiles] = useState<File[]>([]);
  const picker = useRef<HTMLInputElement>(null);
  const send = useMutation({
    mutationFn: ({ value, files }: { value: string; files: File[] }) => o.onSend(value, files),
    // Inert while sending, so nothing typed or attached meanwhile is lost here.
    onSuccess: () => (setText(""), setCaret(0), setFiles([])),
    onSettled: () => ref.current?.focus(),
  });
  const busy = send.isPending;
  const [dragging, setDragging] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  // The @ before the caret opens the picker; Escape closes it for that @.
  const [caret, setCaret] = useState(0);
  const [dismissed, setDismissed] = useState<number | null>(null);
  const found = mentionAt(text, caret);
  const mention = found && found.start !== dismissed ? found : null;
  const search = useTaskSearch(mention?.query ?? "", null);
  const hits = mention && search.q && search.data ? search.data.hits.filter((h) => h.taskId !== o.taskId) : [];
  const pickerId = useId();
  const pick = (h: TaskHit) => {
    if (!mention) return;
    const next = insertTaskLink(text, mention, caret, h);
    setText(next.text);
    setCaret(next.caret);
    requestAnimationFrame(() => (ref.current?.focus(), ref.current?.setSelectionRange(next.caret, next.caret)));
  };
  const nav = useListNav(hits.length, (i) => pick(hits[i]!), `${search.q}|${search.dataUpdatedAt}`);
  // Copied now: the browser empties a picker's FileList when its value is reset, before a queued update runs.
  const add = (list: FileList | File[]) => {
    if (busy) return;
    const picked = [...list];
    setFiles((l) => [...l, ...picked]);
  };
  useEffect(() => {
    if (o.focusKey) ref.current?.focus();
  }, [o.focusKey]);
  useEffect(() => {
    if (!o.fill) return;
    setText(o.fill.text);
    const n = o.fill.text.length;
    // After the new text renders, so the caret lands at its end, ready to finish the sentence.
    requestAnimationFrame(() => (ref.current?.focus(), ref.current?.setSelectionRange(n, n)));
    // The key says when to fill; the text alone may repeat.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [o.fill?.key]);

  const tooLong = text.trim().length > MAX_MESSAGE;

  function submit(e?: FormEvent) {
    e?.preventDefault();
    const value = text.trim();
    if ((!value && !files.length) || busy || tooLong) return;
    send.mutate({ value, files });
  }

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (mention && nav.onKey(e)) return;
    if (mention && e.key === "Escape") {
      e.preventDefault();
      setDismissed(mention.start);
      return;
    }
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) void submit();
    if (e.key === "Enter" && !e.shiftKey) e.preventDefault();
  };

  // Files on the clipboard attach; a paste that also carries HTML (a spreadsheet, a document) stays text, unless it is long.
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    if (!o.attach) return;
    const pasted = e.clipboardData.getData("text/plain");
    if (pasted.length > PASTE_AS_FILE) {
      e.preventDefault();
      add([new File([pasted], pastedName(), { type: "text/plain" })]);
      return;
    }
    if (!e.clipboardData.files.length || e.clipboardData.types.includes("text/html")) return;
    e.preventDefault();
    add(e.clipboardData.files);
  };
  // A file dropped anywhere on the box attaches instead of opening in the tab.
  const onDragOver = (e: DragEvent) => {
    if (!hasFiles(e.dataTransfer)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = o.attach ? "copy" : "none";
    if (o.attach) setDragging(true);
  };
  const onDrop = (e: DragEvent) => {
    if (!hasFiles(e.dataTransfer)) return;
    e.preventDefault();
    setDragging(false);
    if (o.attach) add(e.dataTransfer.files);
  };

  return (
    <form
      onSubmit={submit}
      onDragOver={onDragOver}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setDragging(false)}
      onDrop={onDrop}
      className={cn("relative min-w-0 rounded-2 border border-rule-strong bg-raised focus-within:border-ink", dragging && "border-ink")}
    >
      {mention && <MentionPicker id={pickerId} query={mention.query} hits={hits} pending={search.pending} active={nav.active} onActive={nav.setActive} onPick={pick} />}
      <textarea
        ref={ref}
        value={text}
        onChange={(e) => (setText(e.target.value), setCaret(e.target.selectionStart))}
        onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
        aria-controls={mention ? pickerId : undefined}
        aria-autocomplete="list"
        {...(hits.length ? { "aria-activedescendant": hitId(pickerId, nav.active) } : {})}
        onKeyDown={onKey}
        onPaste={onPaste}
        placeholder={o.placeholder}
        autoFocus={o.autoFocus}
        rows={1}
        aria-label="Message"
        readOnly={busy}
        className="field-sizing-content block max-h-60 min-h-[var(--row)] w-full resize-none bg-transparent px-3 py-2.5 text-4 outline-none placeholder:text-ink-3 md:text-3"
      />
      {files.length > 0 && (
        <ul aria-label="Attached files" className="flex min-w-0 flex-wrap gap-1.5 px-2 pb-1.5">
          {files.map((f, i) => (
            <FileChip key={`${f.name}:${f.size}:${f.lastModified}:${i}`} file={f} onRemove={() => !busy && setFiles((l) => l.filter((_, j) => j !== i))} />
          ))}
        </ul>
      )}
      <FormError
        error={
          tooLong
            ? new Error(`Too long to send: ${text.trim().length.toLocaleString()} of ${MAX_MESSAGE.toLocaleString()} characters.${o.attach ? " Paste it again to attach it as a file." : ""}`)
            : send.error
        }
        className="px-3 pb-1 break-words"
      />
      <div className="flex items-center gap-1 px-2 pb-2">
        {o.attach && (
          <>
            <button
              type="button"
              aria-label="Attach files"
              title="Attach files"
              disabled={busy}
              onClick={() => picker.current?.click()}
              className="press inline-flex size-8 shrink-0 items-center justify-center rounded-1 text-ink-2 disabled:opacity-30"
            >
              <Paperclip size={16} strokeWidth={1.75} aria-hidden />
            </button>
            <input
              ref={picker}
              type="file"
              multiple
              hidden
              onChange={(e) => {
                add(e.target.files ?? []);
                e.target.value = "";
              }}
            />
          </>
        )}
        <div className="flex min-w-0 flex-1 items-center gap-1">{o.controls}</div>
        <div className="flex shrink-0 gap-1">
          {/* While a run goes and nothing is typed, Send becomes Stop; typing turns it back to add to the run. */}
          {o.running && o.onStop && !text.trim() && !files.length ? (
            <button type="button" onClick={o.onStop} aria-label="Stop run" title={STOP_RUN_HINT} className="press inline-flex size-8 items-center justify-center rounded-1 bg-ink text-paper">
              <Square size={12} strokeWidth={2} fill="currentColor" aria-hidden />
            </button>
          ) : (
            <button
              type="submit"
              disabled={(!text.trim() && !files.length) || busy || tooLong}
              aria-label="Send"
              className={cn("inline-flex size-8 items-center justify-center rounded-1 bg-ink text-paper transition-opacity duration-[var(--dur-instant)]", "disabled:opacity-30")}
            >
              <ArrowUp size={16} strokeWidth={2} aria-hidden />
            </button>
          )}
        </div>
      </div>
    </form>
  );
}
