// Renders an arbitrary tool arg/result value (typed unknown — every tool's shape differs) as
// readable text: a bare string passes through, everything else gets pretty-printed JSON.
export function formatValue(v: unknown): string {
  if (v === undefined) return "";
  if (typeof v === "string") return v;
  try {
    return JSON.stringify(v, null, 2);
  } catch {
    return String(v);
  }
}
