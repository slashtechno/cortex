// A labelled, scrolling box of code or output, with Copy.
import type { ReactNode } from "react";
import { cn } from "../../lib/cn.ts";
import { CopyButton } from "../CopyButton.tsx";

/** The frame of a scrolling box, which stays in view while its content, drawn without one, scrolls. */
export const codeBox = "mt-1 overflow-auto rounded-1 border border-rule [&>*]:rounded-none [&>*]:border-0";

/** A labelled box with Copy, since selecting all of a long scrolled box is hard on a phone. */
export function CodeBlock({ label, copy, children }: { label: string; copy?: string; children: ReactNode }) {
  return (
    <div className="mt-2">
      <div className="flex items-center justify-between gap-2">
        <p className="min-w-0 text-2 break-words text-ink-3 first-letter:uppercase">{label}</p>
        {copy && <CopyButton text={copy} label={`Copy ${label.split(" · ")[0]}`} className="-my-1.5 -mr-2 shrink-0" />}
      </div>
      <div className={cn(codeBox, "max-h-96")}>{children}</div>
    </div>
  );
}

/** Text in a box with its label; plain text gets Copy. */
export function Block({ label, children }: { label: string; children: ReactNode }) {
  return (
    <CodeBlock label={label} copy={typeof children === "string" ? children : undefined}>
      <Pre>{children}</Pre>
    </CodeBlock>
  );
}

export const Pre = ({ children }: { children: ReactNode }) => <pre className="bg-paper-sunk px-2.5 py-2 font-mono text-1 leading-relaxed whitespace-pre-wrap break-words text-ink-2">{children}</pre>;
