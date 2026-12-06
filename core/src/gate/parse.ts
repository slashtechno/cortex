// A fail-closed reader for simple shell commands: it recognizes plain words, quotes and the operators | && || ;
// and gives up (null) on anything else, so an unrecognized command goes to the reviewer and never runs on its own.

export type Segment = { name: string; args: string[]; text: string; globbed: boolean };

// Expansion, substitution, redirection, grouping, escapes, comments and backgrounding: none of it is read here.
const UNREAD = /[$`<>(){}\\#\n\r]/;
const GLOB = /[*?[]/;

/** The command's simple commands in order, or null when it uses anything this reader does not handle. */
export function parseCommand(command: string): Segment[] | null {
  if (UNREAD.test(command)) return null;
  const segments: Segment[] = [];
  let words: { text: string; globbed: boolean }[] = [];
  let word = "";
  let inWord = false;
  let globbed = false;
  let quote: "'" | '"' | null = null;
  const endWord = () => {
    if (inWord) words.push({ text: word, globbed });
    word = "";
    inWord = false;
    globbed = false;
  };
  const endSegment = (): boolean => {
    endWord();
    if (!words.length) return false;
    const [first, ...rest] = words;
    segments.push({ name: first!.text, args: rest.map((w) => w.text), text: words.map((w) => w.text).join(" "), globbed: words.some((w) => w.globbed) });
    words = [];
    return true;
  };
  for (let i = 0; i < command.length; i++) {
    const ch = command[i]!;
    if (quote) {
      if (ch === quote) quote = null;
      else word += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      inWord = true;
      continue;
    }
    if (ch === " " || ch === "\t") {
      endWord();
      continue;
    }
    if (ch === "|" || ch === ";" || ch === "&") {
      const two = command.slice(i, i + 2);
      // A lone & backgrounds and |& redirects stderr; neither is read here.
      if (ch === "&" && two !== "&&") return null;
      if (two === "|&" || two === ";;") return null;
      if (!endSegment()) return null;
      if (two === "&&" || two === "||") i++;
      continue;
    }
    if (GLOB.test(ch)) globbed = true;
    word += ch;
    inWord = true;
  }
  if (quote) return null;
  if (!endSegment() && segments.length) return null;
  return segments.length ? segments : null;
}

/**
 * What a read-only command may be given: only these options pass, so an unknown or abbreviated one (`sort --out=f`)
 * sends the command to review. `flags` are short letters, `arg` short letters that take a value, `long` long names
 * (compared before any `=`), `globs` whether unquoted globs may appear, `positional` which other words are allowed.
 */
type Spec = { flags?: string; arg?: string; long?: string[]; globs?: boolean; positional?: RegExp | false };

// Only commands that read no config, rc file or helper from the tree or home and run no pager or other program,
// so nothing written to the workspace can turn them into execution. Anything else (git, find, sed, awk, less, make...) is reviewed.
// Globs are allowed only where no option could do harm, since a glob may expand to a file named like an option.
const SPECS: Record<string, Spec> = {
  ls: {
    flags: "1aAbBcCdfFghHiklLmnopqrRsStuUvxX",
    long: [
      "all",
      "almost-all",
      "human-readable",
      "recursive",
      "reverse",
      "size",
      "sort",
      "time",
      "color",
      "classify",
      "directory",
      "inode",
      "numeric-uid-gid",
      "full-time",
      "group-directories-first",
      "si",
      "literal",
      "dereference",
    ],
    globs: true,
  },
  cat: { flags: "AbeEnstTuv", long: ["number", "number-nonblank", "show-all", "show-ends", "show-tabs", "squeeze-blank", "show-nonprinting"], globs: true },
  head: { flags: "qvz", arg: "nc", long: ["lines", "bytes", "quiet", "silent", "verbose", "zero-terminated"], globs: true },
  tail: { flags: "qvzfF", arg: "ncs", long: ["lines", "bytes", "quiet", "silent", "verbose", "zero-terminated", "follow", "retry", "sleep-interval"], globs: true },
  wc: { flags: "clmwL", long: ["bytes", "chars", "lines", "words", "max-line-length"], globs: true },
  grep: {
    flags: "EFGPiwxyvcLlonhHqsbrRaIzZUT",
    arg: "eABCmdD",
    long: [
      "extended-regexp",
      "fixed-strings",
      "basic-regexp",
      "perl-regexp",
      "ignore-case",
      "word-regexp",
      "line-regexp",
      "count",
      "files-with-matches",
      "files-without-match",
      "only-matching",
      "line-number",
      "no-filename",
      "with-filename",
      "quiet",
      "silent",
      "no-messages",
      "recursive",
      "dereference-recursive",
      "include",
      "exclude",
      "exclude-dir",
      "context",
      "before-context",
      "after-context",
      "max-count",
      "color",
      "colour",
      "invert-match",
      "text",
      "null",
      "regexp",
      "binary-files",
      "label",
    ],
    globs: true,
  },
  stat: { flags: "Lft", arg: "c", long: ["dereference", "file-system", "format", "printf", "terse"], globs: true },
  file: { flags: "bhLiz", long: ["brief", "mime", "mime-type", "mime-encoding", "dereference", "no-dereference"], globs: true },
  du: {
    flags: "achHkLmsxb0",
    arg: "dBt",
    long: ["all", "human-readable", "summarize", "max-depth", "total", "si", "apparent-size", "block-size", "exclude", "threshold", "one-file-system", "dereference", "bytes"],
    globs: true,
  },
  df: { flags: "ahHiklPT", arg: "tBx", long: ["all", "human-readable", "si", "inodes", "local", "portable", "print-type", "total", "type", "output", "block-size"], globs: true },
  echo: { flags: "neE", globs: true },
  pwd: { flags: "LP", positional: false },
  which: { flags: "a" },
  // No options, and only a +FORMAT: any other word sets the clock.
  date: { positional: /^\+/ },
  // Without -o (writes a file) and -R and -H (write HTML).
  tree: { flags: "adlfixApugsDFvtrUNQhCn", arg: "LPI", long: ["dirsfirst", "noreport", "charset", "filelimit", "prune", "matchdirs", "ignore-case", "du", "si", "gitignore"] },
};
SPECS.egrep = SPECS.fgrep = SPECS.grep!;

/** Whether every option is one the command's spec lists. */
function optionsRead(spec: Spec, args: string[]): boolean {
  let positional = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (positional || a === "-" || !a.startsWith("-")) {
      if (spec.positional === false || (spec.positional && !spec.positional.test(a))) return false;
      continue;
    }
    if (a === "--") {
      positional = true;
      continue;
    }
    if (a.startsWith("--")) {
      if (!spec.long?.includes(a.slice(2).split("=")[0]!)) return false;
      continue;
    }
    // Bundled short flags: each letter must be safe; a letter that takes a value ends the bundle (`-n5`) or takes the next word.
    for (let j = 1; j < a.length; j++) {
      const ch = a[j]!;
      if (spec.arg?.includes(ch)) {
        if (j === a.length - 1) i++;
        break;
      }
      if (!spec.flags?.includes(ch)) return false;
    }
  }
  return true;
}

/** Whether one simple command only reads. */
export function readsOnly(s: Segment): boolean {
  if (/[=/]/.test(s.name) || !Object.hasOwn(SPECS, s.name)) return false;
  const spec = SPECS[s.name]!;
  if (s.globbed && !spec.globs) return false;
  return optionsRead(spec, s.args);
}

/** True only when every part of the command is a read-only simple command. */
export const readOnlyCommand = (command: string): boolean => parseCommand(command)?.every(readsOnly) ?? false;
