// Splits a source's output into items with stable ids, so a watch sees each one once.
import { createHash } from "node:crypto";

export type SourceItem = { id: string; text: string };

const ITEM_CHARS = 2000;
const ID_KEYS = ["id", "uid", "messageId", "message_id", "threadId", "url", "link", "guid"];
// Fields that hold a list of items in common tool results.
const LIST_KEYS = ["items", "messages", "results", "data", "entries", "emails", "threads", "events", "pages"];

const hash = (s: string) => createHash("sha256").update(s).digest("base64url").slice(0, 22);
const clip = (s: string) => (s.length > ITEM_CHARS ? `${s.slice(0, ITEM_CHARS)}…` : s);

function fromValue(v: unknown): SourceItem {
  const text = typeof v === "string" ? v : JSON.stringify(v);
  const key = v && typeof v === "object" ? ID_KEYS.map((k) => (v as Record<string, unknown>)[k]).find((x) => typeof x === "string" || typeof x === "number") : undefined;
  return { id: key !== undefined ? `id:${key}` : `h:${hash(text)}`, text: clip(text) };
}

function list(v: unknown): unknown[] | null {
  if (Array.isArray(v)) return v;
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  for (const k of LIST_KEYS) if (Array.isArray(o[k])) return o[k] as unknown[];
  const arrays = Object.values(o).filter(Array.isArray);
  return arrays.length === 1 ? (arrays[0] as unknown[]) : null;
}

/**
 * A JSON list (or an object with one list) gives one item per element, keyed by its id field or a hash.
 * Anything else, such as a fetched page, is one item keyed by a hash of its text, so it counts as new when it changes.
 * `skipLines` drops a header that changes on every read (web_fetch's address and status line).
 */
export function itemsOf(output: string, skipLines = 0): SourceItem[] {
  const body = output.split("\n").slice(skipLines).join("\n").trim();
  if (!body) return [];
  try {
    const items = list(JSON.parse(body));
    if (items) return items.map(fromValue);
  } catch {}
  return [{ id: `h:${hash(body)}`, text: clip(body) }];
}
