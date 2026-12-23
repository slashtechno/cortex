// Select mode for a list: whether it is on, and the picked ids, kept to ids the list still has.
import { useMemo, useState } from "react";

export type Selection = {
  on: boolean;
  /** Either way, nothing is picked after. */
  setOn: (on: boolean) => void;
  ids: ReadonlySet<string>;
  has: (id: string) => boolean;
  toggle: (id: string) => void;
  /** Replaces the selection. */
  set: (ids: Iterable<string>) => void;
};

/** `present`: the ids the list shows now; a row that leaves the list leaves the selection. */
export function useSelection(present: readonly string[]): Selection {
  // Null while select mode is off.
  const [raw, setRaw] = useState<ReadonlySet<string> | null>(null);
  const ids = useMemo(() => new Set(present.filter((id) => raw?.has(id))), [present, raw]);
  return {
    on: raw !== null,
    setOn: (on) => setRaw(on ? new Set() : null),
    ids,
    has: (id) => ids.has(id),
    toggle: (id) => setRaw((s) => (s?.has(id) ? new Set([...s].filter((x) => x !== id)) : new Set([...(s ?? []), id]))),
    set: (next) => setRaw(new Set(next)),
  };
}
