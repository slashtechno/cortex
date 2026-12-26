// One line cut in the middle, so a path keeps its file name and a file name its extension.
import { cn } from "../lib/cn.ts";

// The most kept from the end: a short name whole, a long one's version and extension such as "-v2.pdf".
const TAIL = 16;

/** Where the kept end starts: after the last folder, but at most TAIL characters from the end. */
function cut(text: string): number {
  const slash = text.replace(/\/+$/, "").lastIndexOf("/");
  const at = Math.max(slash + 1, text.length - TAIL);
  // A start no wider than its own "…" is not worth cutting.
  if (at <= 2) return 0;
  // Never between the two halves of an emoji.
  return /[\uDC00-\uDFFF]/.test(text[at] ?? "") ? at - 1 : at;
}

export function MiddleTruncate({ text, className }: { text: string; className?: string }) {
  const at = cut(text);
  return (
    // `truncate` would set nowrap, which drops the space before the cut.
    <span className={cn("flex min-w-0 whitespace-pre", className)} title={text}>
      {at > 0 && <span className="min-w-[2ch] overflow-hidden text-ellipsis">{text.slice(0, at)}</span>}
      <span className="max-w-full shrink-0 overflow-hidden text-ellipsis">{text.slice(at)}</span>
    </span>
  );
}
