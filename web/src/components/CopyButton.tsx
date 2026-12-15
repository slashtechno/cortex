// Copy to the clipboard with a moment of "Copied" in place of the icon; a refused copy is a toast.
import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import { cn } from "../lib/cn.ts";
import { useToast } from "./Toaster.tsx";
import { errorText } from "./Form.tsx";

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
    <button
      type="button"
      aria-label={copied ? "Copied" : label}
      title={label}
      onClick={() => void copy(text)}
      className={cn("press inline-flex size-8 items-center justify-center rounded-1 text-ink-3", className)}
    >
      <Icon size={14} strokeWidth={1.75} aria-hidden />
    </button>
  );
}
