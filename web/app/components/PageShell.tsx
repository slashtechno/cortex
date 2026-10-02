import * as React from "react";
import { cn } from "../lib/cn.ts";

// The one place page width and padding are defined. `wide` suits table-heavy pages; `fill` makes
// the shell exactly as tall as the space below Nav, so chat can pin its composer and scroll only the message list.
export function PageShell({
  children,
  wide = false,
  fill = false,
}: {
  children: React.ReactNode;
  wide?: boolean;
  fill?: boolean;
}) {
  return (
    <div
      className={cn(
        "mx-auto p-3 sm:p-6",
        wide ? "max-w-6xl" : "max-w-4xl",
        fill && "flex h-full min-h-0 flex-col"
      )}
    >
      {children}
    </div>
  );
}

export function PageTitle({ children }: { children: React.ReactNode }) {
  return <h1 className="mb-4 text-xl font-semibold">{children}</h1>;
}
