// Address rules: which recipients' mail a connection may read, as patterns where * stands for any run of characters.
// Matching is a plain left-to-right scan, never a regular expression: the text matched comes from headers anyone can write.

const MAX = 320;

/** Whether `address` matches `pattern`, ignoring case. Only * is special. */
export function addressMatches(pattern: string, address: string): boolean {
  const a = address.trim().toLowerCase();
  if (a.length > MAX) return false;
  const parts = pattern.trim().toLowerCase().split("*");
  const first = parts[0]!;
  const last = parts.at(-1)!;
  if (parts.length === 1) return a === first;
  if (a.length < first.length + last.length || !a.startsWith(first) || !a.endsWith(last)) return false;
  // Each middle piece is found at its earliest place after the one before, which is enough when * is the only wildcard.
  let at = first.length;
  const end = a.length - last.length;
  for (const piece of parts.slice(1, -1)) {
    const hit = a.indexOf(piece, at);
    if (hit < 0 || hit + piece.length > end) return false;
    at = hit + piece.length;
  }
  return true;
}

/** Why a pattern is refused, or null. One that would match every address is refused: Everything is the explicit choice for that. */
export function badAddressPattern(pattern: string): string | null {
  const p = pattern.trim();
  if (p.length > MAX) return "An address is at most 320 characters.";
  if (!p.includes("@") || /\s/.test(p)) return `${p} is not an address. Write one like you+cortex@gmail.com; * matches anything.`;
  if (p.replace(/[*@.]/g, "").length < 3) return `${p} matches too much. Choose Everything to allow all mail.`;
  return null;
}

/** The longest run without a *, which the server can search for before the full check here. */
export const addressLiteral = (pattern: string): string => pattern.split("*").reduce((best, part) => (part.length > best.length ? part : best), "");

/** `to`: the To and Cc addresses. `delivered`: the address in the topmost Delivered-To or X-Original-To header; empty when the message has neither. */
export type Recipients = { to: string[]; delivered: string[] };

/** Whether any recipient header names an allowed address. A sender can forge one, but that only admits their own message, which they could send to the address anyway. */
export function addressedTo(patterns: string[], r: Recipients): boolean {
  return [...r.delivered, ...r.to].some((a) => patterns.some((p) => addressMatches(p, a)));
}
