import type { ButtonHTMLAttributes } from "react";
import { cn } from "../lib/cn.ts";

type Props = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-label"> & { label: string };

/** Icon-only button. `label` is both the accessible name and the desktop tooltip. */
export function IconButton({ label, className, ...props }: Props) {
  return <button type="button" aria-label={label} title={label} className={cn("rounded p-1", className)} {...props} />;
}

/** IconButton shown on hover from `sm` up (inside a `group`), and always visible on touch. */
export function HoverAction({ className, ...props }: Props) {
  return (
    <IconButton
      className={cn(
        "text-muted-foreground opacity-100 transition-opacity hover:text-foreground sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100",
        className
      )}
      {...props}
    />
  );
}
