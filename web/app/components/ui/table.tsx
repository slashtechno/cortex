import * as React from "react";
import { cn } from "../../lib/cn.ts";

export function Table({ className, ...props }: React.TableHTMLAttributes<HTMLTableElement>) {
  return (
    <div className="relative w-full overflow-x-auto">
      <table className={cn("w-full border-collapse text-sm", className)} {...props} />
    </div>
  );
}
export function THead({ className, ...props }: React.HTMLAttributes<HTMLTableSectionElement>) {
  return <thead className={cn("border-b border-border text-left", className)} {...props} />;
}
export function TBody(props: React.HTMLAttributes<HTMLTableSectionElement>) {
  return <tbody {...props} />;
}
export function TR({ className, ...props }: React.HTMLAttributes<HTMLTableRowElement>) {
  return <tr className={cn("border-b border-border last:border-0", className)} {...props} />;
}
// whitespace-nowrap keeps a header at its natural width so a wide table
// scrolls horizontally (via Table's overflow-x-auto) instead of every header
// wrapping mid-word into a squashed, overlapping mess on a narrow viewport.
export function TH({ className, ...props }: React.ThHTMLAttributes<HTMLTableCellElement>) {
  return (
    <th
      className={cn("whitespace-nowrap py-2 pr-4 text-left font-medium text-muted-foreground", className)}
      {...props}
    />
  );
}
// break-words: table cells don't clip overflow by default — an unbroken
// token (an id, a hash) wider than its column bleeds into the next cell
// instead of wrapping, especially under table-fixed's rigid column widths.
// align-top keeps a row sane once one cell wraps to multiple lines while
// its siblings stay single-line. Callers that want single-line ellipsis
// instead (e.g. a URL column) override with their own `truncate`.
export function TD({ className, ...props }: React.TdHTMLAttributes<HTMLTableCellElement>) {
  return <td className={cn("break-words py-2 pr-4 align-top", className)} {...props} />;
}
