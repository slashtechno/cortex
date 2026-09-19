// Best-effort static scan of a proposed skill's raw TypeScript source for patterns a human
// reviewer would want flagged before approving. This is substring/regex matching, NOT a parser —
// KNOWN LIMITATION (see sandbox/egressProxy.ts for the same "state it plainly" style): it can
// both miss disguised access (e.g. `require("fs" + "")`) and flag something benign (a URL quoted
// inside a comment or string that isn't actually fetched). Nothing here is enforced — see
// registry.ts's SkillModule.REQUIRES.hosts and plans/2026-09-18_post_refactor.md's
// Worker-isolation phase for what real enforcement looks like.

export interface RedFlag {
  pattern: string;
  message: string;
}

const MODULE_FLAGS: { re: RegExp; pattern: string; message: string }[] = [
  {
    re: /require\(\s*["']node:fs(\/promises)?["']\s*\)|from\s+["']node:fs(\/promises)?["']|require\(\s*["']fs(\/promises)?["']\s*\)|from\s+["']fs(\/promises)?["']/,
    pattern: "node:fs",
    message: "imports the filesystem module — can read files beyond what the sandbox model implies",
  },
  {
    re: /require\(\s*["']node:net["']\s*\)|from\s+["']node:net["']|require\(\s*["']net["']\s*\)|from\s+["']net["']/,
    pattern: "node:net",
    message: "imports raw TCP sockets — can reach hosts not covered by its declared hosts list",
  },
  {
    re: /require\(\s*["']node:child_process["']\s*\)|from\s+["']node:child_process["']|require\(\s*["']child_process["']\s*\)|from\s+["']child_process["']/,
    pattern: "node:child_process",
    message: "imports child_process — can execute arbitrary shell commands",
  },
  {
    re: /\beval\s*\(|\bnew\s+Function\s*\(/,
    pattern: "eval/Function",
    message: "uses eval/Function — can execute arbitrary dynamically-generated code",
  },
];

const URL_RE = /https?:\/\/[^\s"'`)]+/g;

function hostnameOf(url: string): string | null {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

// Extracts `hosts: [...]` string literals out of a REQUIRES object in source text — a text-level
// read, not an evaluated import, so the review card can show a proposed skill's declared hosts
// without executing its code before a human has approved it (the authoritative value, recorded
// at approval time, comes from registry.ts's SkillModule.REQUIRES.hosts via approve.ts).
export function extractDeclaredHosts(source: string): string[] {
  const match = source.match(/hosts\s*:\s*\[([^\]]*)\]/);
  if (!match) return [];
  const literals = [...match[1].matchAll(/["'`]([^"'`]+)["'`]/g)].map((m) => m[1]);
  return [...new Set(literals)];
}

// One flag per matched pattern, deduplicated by pattern across all files. `declaredHosts` comes
// from extractDeclaredHosts (proposed) or the approved DB row (already-approved) — either way,
// it's the skill's own claim, checked against literal URLs found in its source.
export function scanForRedFlags(source: string, declaredHosts: string[]): RedFlag[] {
  const flags: RedFlag[] = [];
  for (const { re, pattern, message } of MODULE_FLAGS) {
    if (re.test(source)) flags.push({ pattern, message });
  }

  const declared = new Set(declaredHosts);
  const flaggedUrls = new Set<string>();
  for (const url of source.match(URL_RE) ?? []) {
    const host = hostnameOf(url);
    if (host && !declared.has(host) && !flaggedUrls.has(url)) {
      flaggedUrls.add(url);
      flags.push({
        pattern: "hardcoded-url",
        message: `hardcodes a URL not covered by its declared hosts: ${url}`,
      });
    }
  }
  return flags;
}
