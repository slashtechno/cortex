// A search snippet: the matched words, which the server wraps in MARK characters, shown highlighted.
import { MARK } from "@cortex/shared";
import { cn } from "../lib/cn.ts";

/** The snippet as text and marked parts; a mark the server never closed runs to the end. */
export function snippetParts(text: string): { text: string; mark: boolean }[] {
  const parts: { text: string; mark: boolean }[] = [];
  for (const [i, chunk] of text.split(MARK.open).entries()) {
    const [inside, ...after] = i === 0 ? [undefined, chunk] : chunk.split(MARK.close);
    if (inside) parts.push({ text: inside, mark: true });
    const rest = after.join("");
    if (rest) parts.push({ text: rest, mark: false });
  }
  return parts;
}

export function Snippet({ text, className }: { text: string; className?: string }) {
  return (
    <p className={cn("line-clamp-2 text-2 break-words text-ink-2", className)}>
      {snippetParts(text.replace(/\s+/g, " ").trim()).map((p, i) =>
        p.mark ? (
          <mark key={i} className="rounded-[2px] bg-signal-wash text-ink">
            {p.text}
          </mark>
        ) : (
          p.text
        ),
      )}
    </p>
  );
}
