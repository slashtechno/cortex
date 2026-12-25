// The message box. Input is kept until the server accepts it, and every failure is shown beside it.
import { useMutation, useMutationState } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState, type ClipboardEvent, type DragEvent, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { ArrowUp, Paperclip, Square, X } from "lucide-react";
import { MAX_MESSAGE, type TaskHit } from "@cortex/shared";
import { cn } from "../lib/cn.ts";
import { floatClass } from "../lib/control.ts";
import { insertTaskLink, mentionAt } from "../lib/taskLink.ts";
import { useListNav } from "../lib/listNav.ts";
import { useTaskSearch } from "../lib/search.ts";
import { isSendKey, SEND_KEY } from "../lib/keys.ts";
import { STORED, useStored, type StoredKey } from "../lib/stored.ts";
import { TaskHits, hitId } from "./TaskHits.tsx";
import { FormError, IconButton } from "./Form.tsx";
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
      <IconButton icon={X} label={`Remove ${file.name}`} size="xs" onClick={onRemove} className="text-ink-3" />
    </li>
  );
}

/** Send and Stop, which share one place. */
const mainButton = "hit inline-flex size-8 items-center justify-center rounded-1 bg-ink text-paper transition-opacity duration-[var(--dur-instant)] disabled:opacity-30";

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
    <div className={cn(floatClass, "absolute inset-x-0 bottom-full z-20 mb-2 max-h-[min(20rem,50dvh)] overflow-y-auto overscroll-contain p-1.5")}>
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
 * `focusKey`: focuses the box each time it changes. `attach`: files can be sent with the message, picked, pasted or dropped.
 * `taskId`: the task the box writes to, which @ does not offer. `draft`: where the unsent text is kept, and its files until a reload, so both outlive the box.
 */
export function Composer(o: {
  placeholder: string;
  running?: boolean;
  onSend: (text: string, files: File[]) => Promise<void>;
  onStop?: () => void;
  stopping?: boolean;
  focusKey?: string;
  attach?: boolean;
  taskId?: string;
  draft: StoredKey<string>;
  /** Beside the attach button: the task's mode and model. */
  controls?: ReactNode;
}) {
  const [text, setText] = useStored(o.draft);
  const [files, setFiles] = useStored(STORED.unsentFiles(o.draft.name));
  const picker = useRef<HTMLInputElement>(null);
  // Under the draft's name, so a box left and opened again shows the send still going, or why it failed.
  const mutationKey = ["send", o.draft.name];
  const send = useMutation({
    mutationKey,
    mutationFn: ({ value, files }: { value: string; files: File[] }) => o.onSend(value, files),
    // Inert while sending, so nothing typed or attached meanwhile is lost here.
    onSuccess: () => (setText(o.draft.fallback), setCaret(0), setFiles([])),
    onSettled: () => ref.current?.focus(),
  });
  const last = useMutationState({ filters: { mutationKey }, select: (m) => m.state }).at(-1);
  const busy = last?.status === "pending";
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
  const nav = useListNav(hits.length, (i) => !search.stale && pick(hits[i]!), `${search.q}|${search.dataUpdatedAt}`);
  const add = (list: FileList | File[]) => {
    if (busy) return;
    setFiles([...files, ...list]);
  };
  useEffect(() => {
    const box = ref.current!;
    if (!o.focusKey) return;
    box.focus();
    // At the end of what is there, ready to finish the sentence.
    box.setSelectionRange(box.value.length, box.value.length);
  }, [o.focusKey]);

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
    if (!isSendKey(e)) return;
    e.preventDefault();
    submit();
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
        aria-activedescendant={hits.length ? hitId(pickerId, nav.active) : undefined}
        onKeyDown={onKey}
        onPaste={onPaste}
        placeholder={o.placeholder}
        rows={1}
        aria-label="Message"
        readOnly={busy}
        className="field-sizing-content block max-h-60 min-h-[var(--row)] w-full resize-none bg-transparent px-3 py-2.5 text-4 outline-none placeholder:text-ink-3 md:text-3"
      />
      {files.length > 0 && (
        <ul aria-label="Attached files" className="flex min-w-0 flex-wrap gap-1.5 px-2 pb-1.5">
          {files.map((f, i) => (
            <FileChip key={`${f.name}:${f.size}:${f.lastModified}:${i}`} file={f} onRemove={() => !busy && setFiles(files.filter((_, j) => j !== i))} />
          ))}
        </ul>
      )}
      <FormError
        error={
          tooLong
            ? new Error(`Too long to send: ${text.trim().length.toLocaleString("en")} of ${MAX_MESSAGE.toLocaleString("en")} characters.${o.attach ? " Paste it again to attach it as a file." : ""}`)
            : (last?.error ?? null)
        }
        className="px-3 pb-1 break-words"
      />
      <div className="flex items-center gap-1 px-2 pb-2">
        {o.attach && (
          <>
            <IconButton icon={Paperclip} label="Attach files" disabled={busy} onClick={() => picker.current?.click()} />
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
        <div className="flex min-w-0 flex-1 items-center gap-1 max-sm:gap-0">{o.controls}</div>
        <div className="flex shrink-0 gap-1">
          {/* While a run goes and nothing is typed, Send becomes Stop; typing turns it back to add to the run. */}
          {o.running && o.onStop && !text.trim() && !files.length ? (
            // Send becomes this button once a message is off, so the second click of a double click on Send lands here.
            <button type="button" onClick={(e) => e.detail < 2 && o.onStop?.()} disabled={o.stopping} aria-label="Stop run" title={STOP_RUN_HINT} className={mainButton}>
              <Square size={12} strokeWidth={2} fill="currentColor" aria-hidden />
            </button>
          ) : (
            <button
              type="submit"
              disabled={(!text.trim() && !files.length) || busy || tooLong}
              aria-label="Send"
              aria-keyshortcuts={SEND_KEY.aria}
              title={`Send (${SEND_KEY.label})`}
              className={mainButton}
            >
              <ArrowUp size={16} strokeWidth={2} aria-hidden />
            </button>
          )}
        </div>
      </div>
    </form>
  );
}
