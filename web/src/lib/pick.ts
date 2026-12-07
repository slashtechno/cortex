// What a searchable select shows: the options that match every typed word and every chosen tag, in their groups.
export type Pickable = { label: unknown; text?: string; tags?: string[] };
export type PickGroup<O> = { label: string; options: O[] };

/** Past this many options a select gets a search field. */
export const SEARCH_FROM = 8;

/** The words an option is found by: its `text`, else a plain-string label. */
export const textOf = (o: Pickable) => o.text ?? (typeof o.label === "string" ? o.label : "");

/** A group's name counts as a match for its options, so "ollama gemma" finds gemma under Ollama. */
export function filterGroups<O extends Pickable>(groups: PickGroup<O>[], query: string, tags: string[] = []): PickGroup<O>[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return groups
    .map((g) => {
      const group = g.label.toLowerCase();
      return {
        label: g.label,
        options: g.options.filter((o) => {
          if (!tags.every((t) => o.tags?.includes(t))) return false;
          const hay = `${textOf(o)} ${(o.tags ?? []).join(" ")} ${group}`.toLowerCase();
          return words.every((w) => hay.includes(w));
        }),
      };
    })
    .filter((g) => g.options.length);
}

/** The tags worth a chip: those of `offered` that at least one option carries, but not every one. */
export function usefulTags<O extends Pickable>(groups: PickGroup<O>[], offered: string[]): string[] {
  const all = groups.flatMap((g) => g.options);
  return offered.filter((t) => {
    const n = all.filter((o) => o.tags?.includes(t)).length;
    return n > 0 && n < all.length;
  });
}
