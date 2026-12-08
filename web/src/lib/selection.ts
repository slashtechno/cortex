// A set of selected ids for a list, kept to ids the list still has.
import { useCallback, useMemo, useState } from "react";

export type Selection = {
  ids: Set<string>;
  has: (id: string) => boolean;
  toggle: (id: string) => void;
  /** Replaces the selection. */
  set: (ids: Iterable<string>) => void;
  clear: () => void;
};

/** `present`: the ids the list shows now; a row that leaves the list leaves the selection. */
export function useSelection(present: readonly string[]): Selection {
  const [raw, setRaw] = useState<Set<string>>(() => new Set());
  const ids = useMemo(() => new Set(present.filter((id) => raw.has(id))), [present, raw]);
  const toggle = useCallback(
    (id: string) =>
      setRaw((s) => {
        const next = new Set(s);
        if (!next.delete(id)) next.add(id);
        return next;
      }),
    [],
  );
  const set = useCallback((next: Iterable<string>) => setRaw(new Set(next)), []);
  const clear = useCallback(() => setRaw(new Set()), []);
  return { ids, has: (id) => ids.has(id), toggle, set, clear };
}
