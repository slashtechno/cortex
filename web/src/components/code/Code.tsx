// Code with highlighting and line numbers, or a line diff when `before` is given; plain text shows while the highlighter loads.
import { lazy, Suspense } from "react";
import { Pre } from "../log/CodeBlock.tsx";

const Highlighted = lazy(() => import("./Highlighted.tsx"));

/** `line`: a line to mark and scroll to. `tall`: draw only the rows in view, for a long file. */
export function Code(p: { name: string; text: string; before?: string; numbers?: boolean; line?: number; tall?: boolean }) {
  return (
    <Suspense
      fallback={
        <div className="overflow-hidden rounded-1 border border-rule">
          <Pre>{p.text}</Pre>
        </div>
      }
    >
      <Highlighted {...p} />
    </Suspense>
  );
}
