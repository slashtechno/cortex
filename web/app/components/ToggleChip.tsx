import type { ButtonHTMLAttributes } from "react";
import { cn } from "../lib/cn.ts";

/** Bordered button; with `pressed` set it reads as an on/off toggle. */
export function ToggleChip({
  pressed,
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { pressed?: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      className={cn(
        "rounded-md border px-2 py-1 text-left disabled:pointer-events-none disabled:opacity-60",
        pressed ? "border-primary bg-primary/15 text-foreground" : "border-border text-muted-foreground hover:bg-muted",
        className
      )}
      {...props}
    />
  );
}
