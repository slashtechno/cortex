// Reciprocal rank fusion: ranked lists of keys become one ranking, with no scores to calibrate across lists.

/** The constant from Cormack, Clarke and Büttcher (2009): it damps the first ranks so no single list decides alone. */
export const RRF_K = 60;

/** Keys by the sum of 1 / (RRF_K + rank) over the lists that hold them; a tie keeps the order keys were first seen. */
export function fuse(lists: string[][]): string[] {
  const score = new Map<string, number>();
  for (const list of lists) for (const [i, key] of list.entries()) score.set(key, (score.get(key) ?? 0) + 1 / (RRF_K + i + 1));
  return [...score.keys()].sort((a, b) => score.get(b)! - score.get(a)!);
}
