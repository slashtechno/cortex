import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { toast } from "sonner";
import { ArrowUp, FileText, Paperclip, Square, Upload, X } from "lucide-react";
import { splitSource, type QueuedMessage } from "@cortex/shared";
import { api, errorMessage, extractError } from "../lib/api.ts";
import { cn } from "../lib/cn.ts";
import { isPlainEnter } from "../lib/keys.ts";
import { useAutosizeTextarea } from "../lib/useAutosizeTextarea.ts";
import { useFileDrop } from "../lib/useFileDrop.ts";
import { Button } from "./ui/button.tsx";
import { Textarea } from "./ui/textarea.tsx";

interface Attached {
  name: string;
  path: string;
}

/**
 * The message box. Files upload to the chat folder as soon as they are picked, dropped or pasted, and their paths
 * go with the message. Sending while the agent works steers it; Stop takes Send's place.
 */
export function Composer({
  sessionId,
  ensureSession,
  running,
  queued,
  inputRef,
  placeholder,
  toolbar,
  onSend,
  onStop,
}: {
  sessionId: string | null;
  // Creates the chat on first use, so an empty page makes no chat until there is a reason for one.
  ensureSession: () => Promise<string>;
  running: boolean;
  queued: QueuedMessage[];
  inputRef: RefObject<HTMLTextAreaElement | null>;
  placeholder?: string;
  // Settings shown under the box.
  toolbar?: ReactNode;
  onSend: (text: string, attachments: string[], requestId: string) => Promise<boolean>;
  onStop: () => void;
}) {
  const [text, setText] = useState("");
  const [files, setFiles] = useState<Attached[]>([]);
  const [uploading, setUploading] = useState(0);
  const [sending, setSending] = useState(false);
  const pickerRef = useRef<HTMLInputElement>(null);
  // Set while a failed send's message is back in the box, so sending the same text again is the same request.
  const failedRef = useRef<{ requestId: string; text: string } | null>(null);

  useAutosizeTextarea(inputRef, text);
  // Opening another chat starts with an empty box; the chat being created under a first upload keeps its files.
  const previousChat = useRef(sessionId);
  useEffect(() => {
    if (previousChat.current !== null && previousChat.current !== sessionId) setFiles([]);
    previousChat.current = sessionId;
  }, [sessionId]);

  async function upload(picked: File[]) {
    if (picked.length === 0) return;
    setUploading((n) => n + 1);
    try {
      const id = await ensureSession();
      const form = new FormData();
      for (const f of picked) form.append("files[]", f);
      const res = await api.sessions[":id"].files.$post({ param: { id }, query: { scope: "chat" }, form });
      if (!res.ok) throw new Error(await extractError(res, "upload failed"));
      const body = (await res.json()) as { files: Attached[] };
      setFiles((current) => [...current, ...body.files]);
    } catch (err) {
      toast.error(`Could not attach the file: ${errorMessage(err)}`);
    } finally {
      setUploading((n) => n - 1);
    }
  }

  async function remove(file: Attached) {
    setFiles((current) => current.filter((f) => f.path !== file.path));
    if (sessionId) await api.sessions[":id"].files.$delete({ param: { id: sessionId }, query: { scope: "chat", path: file.path } }).catch(() => {});
  }

  const { getRootProps, isDragActive, onPaste } = useFileDrop(upload, true);

  async function send() {
    if (sending || uploading > 0 || (!text.trim() && files.length === 0)) return;
    const message = text;
    const attached = files;
    const requestId = failedRef.current?.text === message ? failedRef.current.requestId : crypto.randomUUID();
    failedRef.current = { requestId, text: message };
    setSending(true);
    setText("");
    setFiles([]);
    const ok = await onSend(
      message,
      attached.map((f) => f.path),
      requestId
    );
    setSending(false);
    if (ok) failedRef.current = null;
    else {
      // A failed send is never lost: the message and files come back.
      setText((current) => current || message);
      setFiles((current) => (current.length ? current : attached));
    }
  }

  // Messages the app wrote for the agent (an approval answer) are not the user's to see in the queue.
  const waiting = queued.filter((q) => !splitSource(q.text).source);
  const canSend = !sending && uploading === 0 && (text.trim().length > 0 || files.length > 0);

  return (
    <div {...getRootProps()} className="relative border-t bg-background/80 px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur sm:px-4">
      {isDragActive && (
        <div className="animate-appear absolute inset-2 z-10 grid place-items-center rounded-xl border-2 border-dashed border-primary bg-background/90 text-sm font-medium">
          <span className="flex items-center gap-2">
            <Upload className="size-4" /> Drop files to attach them
          </span>
        </div>
      )}
      <div className="mx-auto grid max-w-3xl gap-2">
        {waiting.length > 0 && (
          <ul className="grid gap-1" aria-label="Messages waiting for the agent">
            {waiting.map((q) => (
              <li key={q.id} className="truncate rounded-lg border border-dashed px-3 py-1.5 text-xs text-muted-foreground">
                Waiting: {q.text}
              </li>
            ))}
          </ul>
        )}
        {(files.length > 0 || uploading > 0) && (
          <div className="flex flex-wrap gap-1.5">
            {files.map((f) => (
              <span key={f.path} className="inline-flex max-w-full items-center gap-1.5 rounded-lg border bg-card py-1 pr-1 pl-2 text-xs">
                <FileText className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate">{f.name}</span>
                <button type="button" aria-label={`Remove ${f.name}`} onClick={() => remove(f)} className="focus-ring rounded p-0.5 hover:bg-muted">
                  <X className="size-3" />
                </button>
              </span>
            ))}
            {uploading > 0 && <span className="animate-pulse px-2 py-1 text-xs text-muted-foreground">Uploading…</span>}
          </div>
        )}
        <div className="flex items-end gap-2">
          <input
            ref={pickerRef}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              void upload(Array.from(e.target.files ?? []));
              e.target.value = "";
            }}
          />
          <Button type="button" variant="ghost" size="sm" aria-label="Attach files" className="h-9 w-9 px-0" onClick={() => pickerRef.current?.click()}>
            <Paperclip />
          </Button>
          <Textarea
            ref={inputRef}
            value={text}
            placeholder={placeholder ?? (running ? "Add to what the agent is doing…" : "Message the agent")}
            aria-label="Message"
            onChange={(e) => setText(e.target.value)}
            onPaste={onPaste}
            onKeyDown={(e) => {
              if (isPlainEnter(e)) {
                e.preventDefault();
                void send();
              }
            }}
            className="min-h-9 flex-1"
          />
          {running && !canSend ? (
            <Button type="button" variant="outline" onClick={onStop} aria-label="Stop" className="gap-1.5">
              <Square className="size-3.5 fill-current" /> Stop
            </Button>
          ) : (
            <Button
              type="button"
              onClick={() => void send()}
              disabled={!canSend}
              aria-label={running ? "Send to the running agent" : "Send"}
              className={cn("w-9 px-0", running && "w-auto gap-1.5 px-3")}
            >
              <ArrowUp />
              {running && <span>Steer</span>}
            </Button>
          )}
        </div>
        {toolbar}
      </div>
    </div>
  );
}
