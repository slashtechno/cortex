// The bar over a list in select mode: a select-all box, the count, quick picks by group, and the actions for what is picked.
import type { ReactNode } from "react";
import { ListChecks } from "lucide-react";
import { count } from "../lib/format.ts";
import type { Selection } from "../lib/selection.ts";
import { Button, Checkbox } from "./Form.tsx";
import { cn } from "../lib/cn.ts";

/** A named group of rows the user can pick in one tap, such as every paused schedule. Empty groups are hidden. */
export type QuickPick = { label: string; ids: string[] };

export function SelectionBar({ all, selection, picks = [], noun, children }: { all: string[]; selection: Selection; picks?: QuickPick[]; noun: string; children: ReactNode }) {
  const n = selection.ids.size;
  const every = n > 0 && n === all.length;
  const same = (ids: string[]) => ids.length === n && ids.every((id) => selection.has(id));
  return (
    <div className="sticky top-0 z-10 flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-rule bg-paper py-2">
      <Checkbox label={every ? "Select none" : "Select all"} checked={every} mixed={n > 0 && !every} onChange={() => (every ? selection.clear() : selection.set(all))} />
      <span className="min-w-20 text-3 text-ink tabular-nums" aria-live="polite">
        {n ? `${count(n, noun)} selected` : `Select ${noun}s`}
      </span>
      {picks.some((p) => p.ids.length) && (
        <fieldset className="flex flex-wrap gap-1.5 border-0 p-0" aria-label="Select by group">
          {picks
            .filter((p) => p.ids.length)
            .map((p) => (
              <button
                key={p.label}
                type="button"
                aria-pressed={same(p.ids)}
                onClick={() => selection.set(p.ids)}
                className={cn("press h-7 rounded-full pointer-coarse:h-8 border px-2.5 text-2", same(p.ids) ? "border-ink bg-ink-wash font-medium text-ink" : "border-rule-strong text-ink-2")}
              >
                {p.label} <span className="tabular-nums opacity-70">{p.ids.length}</span>
              </button>
            ))}
        </fieldset>
      )}
      <div className="ml-auto flex flex-wrap gap-1.5">{children}</div>
    </div>
  );
}

/** A selected row: a wash that reaches past the text on both sides. */
export const selectedRow = "-mx-2 bg-ink-wash px-2";

/** The button that turns select mode on, and reads Cancel while it is on. */
export function SelectToggle({ selecting, onChange }: { selecting: boolean; onChange: (on: boolean) => void }) {
  return (
    <Button size="sm" variant={selecting ? "outline" : "quiet"} aria-pressed={selecting} onClick={() => onChange(!selecting)}>
      {selecting ? (
        "Cancel"
      ) : (
        <>
          <ListChecks size={14} strokeWidth={1.75} aria-hidden /> Select
        </>
      )}
    </Button>
  );
}
