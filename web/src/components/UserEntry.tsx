// The user's message, marked `you` in the margin. Edit opens it in place; Retry replaces it and everything after.
import { useRef, useState } from "react";
import { Pencil } from "lucide-react";
import { Entry } from "./Entry.tsx";

export function UserEntry({ text, onRetry }: { text: string; onRetry?: (text: string) => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(text);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLTextAreaElement>(null);

  async function retry() {
    const value = draft.trim();
    if (!value || !onRetry) return;
    setBusy(true);
    setError(null);
    try {
      await onRetry(value);
      setEditing(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  if (editing)
    return (
      <Entry label="you">
        <div className="rounded-2 border border-ink bg-raised">
          <textarea
            ref={ref}
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setEditing(false);
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void retry();
              }
            }}
            aria-label="Edit message"
            className="field-sizing-content block max-h-60 min-h-[var(--row)] w-full resize-none bg-transparent px-3 py-2.5 text-4 outline-none md:text-3"
          />
          <div className="flex flex-wrap items-center gap-2 px-2 pb-2">
            <p className="min-w-0 flex-1 pl-1 text-2 text-ink-3">
              {error ? (
                <span role="alert" className="text-fail">
                  {error}
                </span>
              ) : (
                "Replaces this message and everything after it."
              )}
            </p>
            <button type="button" onClick={() => setEditing(false)} className="press h-8 rounded-1 px-2.5 text-2 text-ink-2">
              Cancel
            </button>
            <button type="button" onClick={() => void retry()} disabled={busy || !draft.trim()} className="h-8 rounded-1 bg-ink px-3 text-2 font-medium text-paper disabled:opacity-40">
              {busy ? "Retrying" : "Retry"}
            </button>
          </div>
        </div>
      </Entry>
    );

  return (
    <Entry label="you" className="group">
      <div className="flex items-start gap-2">
        <p className="min-w-0 flex-1 text-4 font-medium whitespace-pre-wrap break-words md:text-3">{text}</p>
        {onRetry && (
          <button
            type="button"
            aria-label="Edit and retry"
            onClick={() => {
              setDraft(text);
              setEditing(true);
            }}
            className="press -mt-1 inline-flex size-8 shrink-0 items-center justify-center rounded-1 text-ink-3 transition-opacity duration-[var(--dur-instant)] focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:hover)]:opacity-0"
          >
            <Pencil size={14} strokeWidth={1.75} aria-hidden />
          </button>
        )}
      </div>
    </Entry>
  );
}
