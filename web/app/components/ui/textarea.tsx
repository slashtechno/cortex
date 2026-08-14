import * as React from "react";
import { cn } from "../../lib/cn.ts";

export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(
  function Textarea({ className, ...props }, ref) {
    return (
      <textarea
        ref={ref}
        rows={1}
        className={cn(
          "flex max-h-40 min-h-9 w-full resize-none rounded-md border border-border bg-transparent px-3 py-1 text-sm shadow-sm transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary disabled:opacity-50",
          className
        )}
        {...props}
      />
    );
  }
);
