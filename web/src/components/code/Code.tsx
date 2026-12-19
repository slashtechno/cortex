// Code with highlighting and line numbers, or a line diff when `before` is given; plain text shows while the highlighter loads.
import { lazy, Suspense, useEffect, useRef } from "react";

const Highlighted = lazy(() => import("./Highlighted.tsx"));

/** Unhighlighted, for text too long to highlight and while the highlighter loads; `line` is marked and scrolled to. */
function Plain({ text, line }: { text: string; line?: number }) {
  const mark = useRef<HTMLElement>(null);
  useEffect(() => {
    mark.current?.scrollIntoView({ block: "center" });
  }, []);
  const lines = line ? text.split("\n") : [];
  const cls = "overflow-auto rounded-1 border border-rule bg-paper-sunk px-2.5 py-2 font-mono text-1 leading-relaxed whitespace-pre-wrap break-words text-ink-2";
  if (!line || line > lines.length) return <pre className={cls}>{text}</pre>;
  return (
    <pre className={cls}>
      {lines.slice(0, line - 1).join("\n")}
      {line > 1 && "\n"}
      <mark ref={mark} className="bg-signal-wash text-ink">
        {lines[line - 1]}
      </mark>
      {line < lines.length && "\n"}
      {lines.slice(line).join("\n")}
    </pre>
  );
}

/** `line`: a line to mark and scroll to. `tall`: draw only the rows in view, for a long file. */
export function Code(p: { name: string; text: string; before?: string; numbers?: boolean; line?: number; tall?: boolean }) {
  return (
    <Suspense fallback={<Plain text={p.text} {...(p.line ? { line: p.line } : {})} />}>
      <Highlighted {...p} />
    </Suspense>
  );
}
