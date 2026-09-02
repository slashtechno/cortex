import * as React from "react";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import { cn } from "../../lib/cn.ts";

export const Popover = PopoverPrimitive.Root;
export const PopoverTrigger = PopoverPrimitive.Trigger;
export const PopoverAnchor = PopoverPrimitive.Anchor;

// Radix's own onPointerDownOutside/onInteractOutside already ignore clicks inside nested
// Radix-portaled content (Select, DropdownMenu, another Popover, Dialog's overlay) — this is
// what ChatControls' hand-rolled pointerdown listener kept needing new patches for as it grew
// more portal-based children. Radix's own layer tracking gets this right by construction.
export function PopoverContent({
  className,
  align = "end",
  sideOffset = 4,
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Content>) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        align={align}
        sideOffset={sideOffset}
        className={cn(
          "z-20 w-[min(22rem,90vw)] max-h-[80vh] overflow-y-auto rounded-md border border-border bg-card p-3 text-card-foreground shadow-lg outline-none",
          "data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95",
          className
        )}
        {...props}
      />
    </PopoverPrimitive.Portal>
  );
}
