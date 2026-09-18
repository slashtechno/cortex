import { vaultCacheSnapshot } from "../vault/vault.ts";

// Below this length a "secret" produces too many false-positive matches against ordinary text
// (a short numeric ID, a two-letter region code) to be worth redacting — matches CLAUDE.md's
// fail-closed-but-not-pathological framing for this feature (TEMP_REFACTOR_DUMP.md section 9.5).
const MIN_SECRET_LENGTH = 6;

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Checks a secret's raw value plus its base64 and URL-encoded forms — a value can reach a log
// transformed by whatever code handled it in between, not just verbatim.
function encodedForms(value: string): string[] {
  const forms = new Set([value]);
  try {
    forms.add(Buffer.from(value, "utf8").toString("base64"));
  } catch {
    // unreachable for a string input, kept defensive rather than assumed
  }
  forms.add(encodeURIComponent(value));
  return [...forms].filter((f) => f.length >= MIN_SECRET_LENGTH);
}

// Scans one string against every vault secret currently cached (not just ones a skill declared
// and used — see TEMP_REFACTOR_DUMP.md section 9.5 item 1) and replaces every match with
// [REDACTED:<name>]. Returns the names actually redacted, for the secret.leak_blocked event.
export function scrubText(text: string): { text: string; leakedNames: string[] } {
  const secrets = vaultCacheSnapshot();
  const leaked = new Set<string>();
  let out = text;
  for (const [name, value] of Object.entries(secrets)) {
    if (value.length < MIN_SECRET_LENGTH) continue;
    for (const form of encodedForms(value)) {
      const pattern = new RegExp(escapeRegExp(form), "g");
      if (pattern.test(out)) {
        leaked.add(name);
        out = out.replace(pattern, `[REDACTED:${name}]`);
      }
    }
  }
  return { text: out, leakedNames: [...leaked] };
}

// Recursively walks an arbitrary JSON-shaped value (tool results are `unknown` and can nest
// objects/arrays) applying scrubText to every string leaf.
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
