// Select mode's parts: the button that turns it on, the bar over the list (a select-all box, the count, quick picks and the actions), and a row's checkbox.
import type { ReactNode } from "react";
import { ListChecks } from "lucide-react";
import { count, plural } from "../lib/format.ts";
import type { Selection } from "../lib/selection.ts";
import { Button, Checkbox } from "./Form.tsx";
import { cn } from "../lib/cn.ts";

/** A named group of rows the user can pick in one tap, such as every paused schedule. Empty groups are hidden. */
export type QuickPick = { label: string; ids: string[] };

export function SelectionBar({ all, selection, picks = [], noun, children }: { all: string[]; selection: Selection; picks?: QuickPick[]; noun: string; children: ReactNode }) {
  const n = selection.ids.size;
  if (!selection.on) return null;
  const every = n > 0 && all.every(selection.has);
  const same = (ids: string[]) => ids.length === n && ids.every((id) => selection.has(id));
  return (
    <div className="sticky top-0 z-10 -mx-2 flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-rule bg-paper px-2 py-2">
      <Checkbox label={every ? "Select none" : "Select all"} checked={every} mixed={n > 0 && !every} onChange={() => selection.set(every ? [] : all)} />
      <span className="min-w-20 text-3 text-ink tabular-nums" aria-live="polite">
        {n ? `${count(n, noun)} selected` : `Select ${plural(noun)}`}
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
      <div className="ml-auto flex flex-wrap gap-1.5">
        {children}
        <Button size="sm" variant="quiet" onClick={() => selection.setOn(false)}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

/** A selected row: a wash that reaches past the text on both sides. */
export const selectedRow = "-mx-2 bg-ink-wash px-2";

/** A row's checkbox, only in select mode. `implied`: picked with the project it is in. */
export function SelectBox({ selection, id, name, implied = false }: { selection: Selection; id: string; name: string; implied?: boolean }) {
  if (!selection.on) return null;
  return <Checkbox label={`Select ${name}`} checked={implied || selection.has(id)} disabled={implied} onChange={() => selection.toggle(id)} />;
}

/** In select mode, a row that opens something picks it instead, wherever it is tapped. */
export function SelectRow({ className, children, ...box }: Parameters<typeof SelectBox>[0] & { className?: string; children: ReactNode }) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: SelectBox renders its control inside the label
    <label className={cn(className, !box.implied && "cursor-pointer")}>
      <SelectBox {...box} />
      {children}
    </label>
  );
}

/** The button that turns select mode on; the bar's Cancel turns it off. */
export function SelectToggle({ selection, label = "Select" }: { selection: Selection; label?: string }) {
  if (selection.on) return null;
  return (
    <Button size="sm" variant="quiet" onClick={() => selection.setOn(true)}>
      <ListChecks size={14} strokeWidth={1.75} aria-hidden /> {label}
    </Button>
  );
}
