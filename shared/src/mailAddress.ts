// Address rules: which recipients' mail a connection may read, as patterns where * stands for any run of characters.
// Matching is a plain left-to-right scan, never a regular expression: the text matched comes from headers anyone can write.

import { globMatches } from "./glob.ts";

const MAX = 320;

/** Whether `address` matches `pattern`, ignoring case. Only * is special. */
export function addressMatches(pattern: string, address: string): boolean {
  const a = address.trim().toLowerCase();
  return a.length <= MAX && globMatches(pattern.trim().toLowerCase(), a);
}

/** Why a pattern is refused, or null. One that would match every address is refused: All mail is the explicit choice for that. */
export function badAddressPattern(pattern: string): string | null {
  const p = pattern.trim();
  if (p.length > MAX) return "An address is at most 320 characters.";
  if (p.includes("*") && p.replace(/[*@.]/g, "").length < 3) return `${p} matches too much. Turn on All mail under Folders instead.`;
  if (!p.includes("@") || /\s/.test(p)) return `${p} is not an address. Write one like you+cortex@gmail.com or *@duck.com.`;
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
