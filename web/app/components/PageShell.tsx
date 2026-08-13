import * as React from "react";

// The one place page width/padding is defined — every route uses this
// instead of repeating its own inline maxWidth/margin/padding, so a layout
// change is one edit, not five.
export function PageShell({ children }: { children: React.ReactNode }) {
  return <div className="mx-auto max-w-3xl p-6">{children}</div>;
}

export function PageTitle({ children }: { children: React.ReactNode }) {
  return <h1 className="mb-4 text-xl font-semibold">{children}</h1>;
}
