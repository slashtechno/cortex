// The message box. Input is kept until the server accepts it, and every failure is shown beside it.
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { ArrowUp, Square } from "lucide-react";
import { cn } from "../lib/cn.ts";

/** `focusKey`: focuses the box each time it changes. */
export function Composer(o: { placeholder: string; running?: boolean; onSend: (text: string) => Promise<void>; onStop?: () => void; autoFocus?: boolean; focusKey?: string }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (o.focusKey) ref.current?.focus();
  }, [o.focusKey]);

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    const value = text.trim();
    if (!value || busy) return;
    setBusy(true);
    setError(null);
    try {
      await o.onSend(value);
      setText("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      ref.current?.focus();
    }
  }

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) void submit();
    if (e.key === "Enter" && !e.shiftKey) e.preventDefault();
  };

  return (
    <form onSubmit={submit} className="rounded-2 border border-rule-strong bg-raised focus-within:border-ink">
      <textarea
        ref={ref}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKey}
        placeholder={o.placeholder}
        autoFocus={o.autoFocus}
        rows={1}
        aria-label="Message"
        className="field-sizing-content block max-h-60 min-h-[var(--row)] w-full resize-none bg-transparent px-3 py-2.5 text-4 outline-none placeholder:text-ink-3 md:text-3"
      />
      <div className="flex items-center gap-2 px-2 pb-2">
        {error && (
          <p role="alert" className="min-w-0 flex-1 truncate pl-1 text-2 text-fail">
            {error}
          </p>
        )}
        <div className="ml-auto flex gap-1">
          {o.running && o.onStop && (
            <button type="button" onClick={o.onStop} className="press inline-flex h-8 items-center gap-1.5 rounded-1 px-2.5 text-2 text-ink-2">
              <Square size={14} strokeWidth={1.75} aria-hidden /> Stop
            </button>
          )}
          <button
            type="submit"
            disabled={!text.trim() || busy}
            aria-label="Send"
            className={cn("inline-flex size-8 items-center justify-center rounded-1 bg-ink text-paper transition-opacity duration-[var(--dur-instant)]", "disabled:opacity-30")}
          >
            <ArrowUp size={16} strokeWidth={2} aria-hidden />
          </button>
        </div>
      </div>
    </form>
  );
}
