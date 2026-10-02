import { vaultCacheSnapshot } from "../vault/vault.ts";

// Shorter values match too much ordinary text (a short numeric ID, a region code) to be worth redacting.
const MIN_SECRET_LENGTH = 6;

// A secret can reach a log transformed on the way, so its base64 and URL-encoded forms are checked too.
function encodedForms(value: string): string[] {
  const forms = new Set([value, Buffer.from(value, "utf8").toString("base64"), encodeURIComponent(value)]);
  return [...forms].filter((f) => f.length >= MIN_SECRET_LENGTH);
}

// Replaces every occurrence of every cached vault secret (declared by a skill or not) with
// [REDACTED:<name>]. leakedNames feeds the secret.leak_blocked event.
export function scrubText(text: string): { text: string; leakedNames: string[] } {
  const leaked = new Set<string>();
  let out = text;
  for (const [name, value] of Object.entries(vaultCacheSnapshot())) {
    if (value.length < MIN_SECRET_LENGTH) continue;
    for (const form of encodedForms(value)) {
      if (!out.includes(form)) continue;
      leaked.add(name);
      out = out.split(form).join(`[REDACTED:${name}]`);
    }
  }
  return { text: out, leakedNames: [...leaked] };
}

// Applies scrubText to every string leaf of a JSON-shaped value (tool results nest arbitrarily).
export function scrubValue<T>(value: T): { value: T; leakedNames: string[] } {
  const leaked = new Set<string>();
  function walk(v: unknown): unknown {
    if (typeof v === "string") {
      const { text, leakedNames } = scrubText(v);
      leakedNames.forEach((n) => leaked.add(n));
      return text;
    }
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") {
      return Object.fromEntries(Object.entries(v).map(([k, val]) => [k, walk(val)]));
    }
    return v;
  }
  return { value: walk(value) as T, leakedNames: [...leaked] };
}
