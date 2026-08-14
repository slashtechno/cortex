import * as React from "react";
import { cn } from "../lib/cn.ts";

// The one place page width/padding is defined — every route uses this
// instead of repeating its own inline maxWidth/margin/padding, so a layout
// change is one edit, not five. `wide` is for table-heavy pages (MCP,
// skills, schedule) where a 3xl cap left most of the screen empty; prose
// pages (chat, settings, vault) stay narrower for readability. Padding
// scales down on small screens instead of eating a fixed 24px on both
// sides of a 390px viewport.
// `fill` opts a page into height-awareness instead of natural document flow
// — it makes this shell (and, via AuthGate, its containing viewport slot) a
// column that's exactly as tall as the space below Nav, so a page like chat
// can pin its own composer to the bottom and give only the message list an
// internal scrollbar, instead of the whole page scrolling.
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
