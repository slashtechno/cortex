// Best-effort regex scan of a proposed skill's source for patterns a reviewer should see. It is not
// a parser: it misses disguised access (`require("f" + "s")`) and can flag benign text such as a URL
// in a comment. Nothing here is enforced; the review card only displays the flags.

export interface RedFlag {
  pattern: string;
  message: string;
}

// Matches a static import, `import "x"`, require("x") or import("x") of a module, with or without the
// `node:` prefix and with any subpath (fs/promises).
function importsModule(name: string): RegExp {
  return new RegExp(`(?:\\brequire\\s*\\(|\\bimport\\s*\\(|\\bfrom\\b|\\bimport\\b)\\s*["'](?:node:)?${name}(?:/\\w+)?["']`);
}

const MODULE_FLAGS: { re: RegExp; pattern: string; message: string }[] = [
  {
    re: importsModule("fs"),
    pattern: "node:fs",
    message: "imports the filesystem module — can read files beyond what the sandbox model implies",
  },
  {
    re: importsModule("net"),
    pattern: "node:net",
    message: "imports raw TCP sockets — can reach hosts not covered by its declared hosts list",
  },
  {
    re: importsModule("child_process"),
    pattern: "node:child_process",
    message: "imports child_process — can execute arbitrary shell commands",
  },
  {
    re: /\bBun\.(?:spawn(?:Sync)?\b|\$)/,
    pattern: "Bun.spawn/$",
    message: "runs subprocesses through Bun — can execute arbitrary shell commands",
  },
  {
    re: /\bBun\.(?:file|write)\b/,
    pattern: "Bun.file/write",
    message: "reads or writes files through Bun — can reach files beyond what the sandbox model implies",
  },
  {
    re: /\bprocess\.env\b/,
    pattern: "process.env",
    message: "reads process environment variables — skills run inside the app process, which holds its own secrets",
  },
  {
    re: /\bimport\s*\(\s*(?!["'][^"']*["']\s*\))/,
    pattern: "dynamic-import",
    message: "imports a module chosen at runtime — can load code that was not reviewed",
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

// Reads `hosts: [...]` literals from source text so the review card can show them without
// executing unapproved code. The authoritative value is recorded at approval (approve.ts).
export function extractDeclaredHosts(source: string): string[] {
  const match = source.match(/hosts\s*:\s*\[([^\]]*)\]/);
  if (!match) return [];
  const literals = [...match[1].matchAll(/["'`]([^"'`]+)["'`]/g)].map((m) => m[1]);
  return [...new Set(literals)];
}

// One flag per matched pattern. `declaredHosts` is the skill's own claim, checked against literal URLs in its source.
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
