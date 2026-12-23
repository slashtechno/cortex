// Copy to the clipboard with a moment of "Copied" in place of the icon; a refused copy is a toast.
import { useEffect, useRef, useState, type ComponentProps } from "react";
import { Check, Copy } from "lucide-react";
import { cn } from "../lib/cn.ts";
import { useToast } from "./Toaster.tsx";
import { Button, errorText, iconClass } from "./Form.tsx";

/** How long a copy shows as done before the icon returns. */
const COPIED_MS = 2000;

export function useCopy() {
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), COPIED_MS);
    } catch (e) {
      toast.add({ title: "Copying failed", description: errorText(e), type: "error" });
    }
  };
  return { copied, copy };
}

/** An icon button that copies `text`; `label` names what it copies, for screen readers and the tooltip. */
export function CopyButton({ text, label, className }: { text: string; label: string; className?: string }) {
  const { copied, copy } = useCopy();
  const Icon = copied ? Check : Copy;
  return (
    <button type="button" aria-label={copied ? "Copied" : label} title={label} onClick={() => void copy(text)} className={cn(iconClass("md"), "text-ink-3", className)}>
      <Icon size={14} strokeWidth={1.75} aria-hidden />
    </button>
  );
}

/** A worded button that copies `text` and reads "Copied" for a moment. */
export function CopyText({ text, children, ...button }: { text: string; children: string } & Pick<ComponentProps<typeof Button>, "variant" | "className">) {
  const { copied, copy } = useCopy();
  const Icon = copied ? Check : Copy;
  return (
    <Button size="sm" {...button} onClick={() => void copy(text)}>
      <Icon size={14} strokeWidth={1.75} aria-hidden /> {copied ? "Copied" : children}
    </Button>
  );
}

/** A command's text: a line breaks between words, never inside a flag. */
export const Words = ({ children }: { children: string }) =>
  children.split(/(\s+)/).map((word, i) =>
    i % 2 ? (
      word
    ) : (
      <span key={i} className="inline-block max-w-full wrap-anywhere">
        {word}
      </span>
    ),
  );

/** Text to use elsewhere, such as a command for a terminal, with Copy. */
export function Command({ children, label = "Copy command", className }: { children: string; label?: string; className?: string }) {
  return (
    <div className={cn("flex items-start gap-1 rounded-1 border border-rule bg-paper-sunk pl-2.5", className)}>
      <code className="min-w-0 flex-1 py-1.5 font-mono text-1 leading-5 text-ink">
        <Words>{children}</Words>
      </code>
      <CopyButton text={children} label={label} />
    </div>
  );
}
