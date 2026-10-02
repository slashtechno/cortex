import type { ComponentProps } from "react";
import { Button } from "./ui/button.tsx";
import { cn } from "../lib/cn.ts";

const TONES = { default: "", muted: "text-muted-foreground", destructive: "text-destructive" } as const;

/** Inline text action with a touch-sized hit area below md. */
export function RowAction({
  tone = "default",
  className,
  ...props
}: Omit<ComponentProps<typeof Button>, "variant" | "size"> & { tone?: keyof typeof TONES }) {
  return (
    <Button
      variant="link"
      size="auto"
      className={cn("min-h-9 px-1.5 md:min-h-0 md:px-0", TONES[tone], className)}
      {...props}
    />
  );
}
