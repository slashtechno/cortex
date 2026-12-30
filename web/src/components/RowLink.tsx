// A list row that opens a task or another place: its state, its title, and a quiet detail beside it, on a line below where the row is narrow.
import type { ReactNode } from "react";
import { Link } from "react-router";
import { cn } from "../lib/cn.ts";
import { ago } from "../lib/format.ts";
import type { Selection } from "../lib/selection.ts";
import { SelectRow } from "./SelectionBar.tsx";
import { StatusGlyph, UnseenDot, type State } from "./Status.tsx";

/** A row's title and detail; `at`: a time after the detail, which a long detail never pushes out. */
export function RowText({ title, detail, at }: { title: ReactNode; detail?: ReactNode; at?: number }) {
  return (
    <span className="@container min-w-0 flex-1">
      <span className="@md:flex @md:items-baseline @md:gap-3">
        <span className="block min-w-0 grow truncate text-3 text-ink">{title}</span>
        {(detail || at !== undefined) && (
          <span className="flex min-w-0 text-2 text-ink-3 tabular-nums @md:max-w-1/2 @md:min-w-36 @md:shrink-[99999] @md:justify-end">
            {detail && <span className="truncate">{detail}</span>}
            {at !== undefined && (
              <span className="shrink-0 whitespace-pre">
                {detail && " · "}
                {ago(at)}
              </span>
            )}
          </span>
        )}
      </span>
    </span>
  );
}

/** `pick`: the list's select mode, in which the row is picked instead of opened. */
export function RowLink({
  to,
  state,
  className,
  pick,
  unseen,
  ...text
}: { to: string; state: State; className?: string; unseen?: boolean; pick?: { selection: Selection; id: string; name: string } } & Parameters<typeof RowText>[0]) {
  const look = cn("press -mx-1.5 flex min-h-[var(--row)] min-w-0 items-center gap-2 rounded-1 px-1.5 py-1", className);
  const shown = (
    <>
      <StatusGlyph state={state} className="shrink-0" />
      {unseen && <UnseenDot />}
      <RowText {...text} />
    </>
  );
  if (pick?.selection.on)
    return (
      <SelectRow {...pick} className={look}>
        {shown}
      </SelectRow>
    );
  return (
    <Link to={to} className={look}>
      {shown}
    </Link>
  );
}
