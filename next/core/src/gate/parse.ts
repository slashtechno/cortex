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
 * (compared before any `=`), `words` single-dash words like find's, `globs` whether unquoted globs may appear.
 */
type Spec = { flags?: string; arg?: string; long?: string[]; words?: string[]; wordArgs?: string[]; globs?: boolean; positional?: RegExp | false; sub?: Record<string, Spec> };

// Globs are allowed only where no option could do harm, since a glob may expand to a file named like an option.
const SPECS: Record<string, Spec> = {
  ls: { flags: "1aAbBcCdfFghHiklLmnopqrRsStuUvxX", long: ["all", "almost-all", "human-readable", "recursive", "reverse", "size", "sort", "time", "color", "classify", "directory", "inode", "numeric-uid-gid", "full-time", "group-directories-first", "si", "literal", "dereference"], globs: true },
  cat: { flags: "AbeEnstTuv", long: ["number", "number-nonblank", "show-all", "show-ends", "show-tabs", "squeeze-blank", "show-nonprinting"], globs: true },
  head: { flags: "qvz", arg: "nc", long: ["lines", "bytes", "quiet", "silent", "verbose", "zero-terminated"], globs: true },
  tail: { flags: "qvzfF", arg: "ncs", long: ["lines", "bytes", "quiet", "silent", "verbose", "zero-terminated", "follow", "retry", "sleep-interval"], globs: true },
  wc: { flags: "clmwL", long: ["bytes", "chars", "lines", "words", "max-line-length"], globs: true },
  grep: {
    flags: "EFGPiwxyvcLlonhHqsbrRaIzZUT",
    arg: "efABCmdD",
    long: ["extended-regexp", "fixed-strings", "basic-regexp", "perl-regexp", "ignore-case", "word-regexp", "line-regexp", "count", "files-with-matches", "files-without-match", "only-matching", "line-number", "no-filename", "with-filename", "quiet", "silent", "no-messages", "recursive", "dereference-recursive", "include", "exclude", "exclude-dir", "context", "before-context", "after-context", "max-count", "color", "colour", "invert-match", "text", "null", "regexp", "binary-files", "label"],
    globs: true,
  },
  du: { flags: "achHkLmsxb0", arg: "dBt", long: ["all", "human-readable", "summarize", "max-depth", "total", "si", "apparent-size", "block-size", "exclude", "threshold", "one-file-system", "dereference", "bytes"], globs: true },
  df: { flags: "ahHiklPT", arg: "tBx", long: ["all", "human-readable", "si", "inodes", "local", "portable", "print-type", "total", "type", "output", "block-size"], globs: true },
  stat: { flags: "Lft", arg: "c", long: ["dereference", "file-system", "format", "printf", "terse"], globs: true },
  echo: { flags: "neE", globs: true },
  printf: { globs: true },
  basename: { flags: "az", arg: "s", long: ["multiple", "suffix", "zero"], globs: true },
  dirname: { flags: "z", long: ["zero"], globs: true },
  realpath: { flags: "emLPqsz", long: ["canonicalize-existing", "canonicalize-missing", "logical", "physical", "quiet", "strip", "no-symlinks", "zero", "relative-to", "relative-base"], globs: true },
  readlink: { flags: "femnqsvz", long: ["canonicalize", "canonicalize-existing", "canonicalize-missing", "no-newline", "quiet", "silent", "verbose", "zero"], globs: true },
  cut: { flags: "nsz", arg: "bcdf", long: ["bytes", "characters", "delimiter", "fields", "only-delimited", "output-delimiter", "complement", "zero-terminated"], globs: true },
  nl: { flags: "p", arg: "bdfhilnsvw", globs: true },
  tr: { flags: "cdsCt", long: ["complement", "delete", "squeeze-repeats", "truncate-set1"] },
  pwd: { flags: "LP", positional: false },
  whoami: { positional: false },
  id: { flags: "gGnruz", globs: true },
  uname: { flags: "asnrvmpio", positional: false },
  which: { flags: "a" },
  true: {},
  false: {},
  cd: { flags: "LP" },
  // Without -o, --output, -T or --compress-program, which write files or run a program.
  sort: { flags: "bdfgiMhnRrVcCmsuz", arg: "ktS", long: ["ignore-leading-blanks", "dictionary-order", "ignore-case", "general-numeric-sort", "human-numeric-sort", "month-sort", "numeric-sort", "random-sort", "reverse", "version-sort", "check", "merge", "stable", "unique", "key", "field-separator", "zero-terminated", "buffer-size", "parallel"] },
  // Without -o (writes a file) and -R and -H (write HTML).
  tree: { flags: "adlfixApugsDFvtrUNQhCn", arg: "LPI", long: ["dirsfirst", "noreport", "charset", "filelimit", "prune", "matchdirs", "ignore-case", "du", "si", "gitignore"] },
  // Only a +FORMAT positional: any other sets the clock.
  date: { flags: "uR", arg: "dr", long: ["date", "utc", "universal", "rfc-email", "iso-8601", "rfc-3339", "reference"], positional: /^\+/ },
  hostname: { flags: "sfidAI", positional: false },
  // Tests and actions that only read; -exec, -delete, -ok and -fprint* are not here.
  find: {
    words: ["-print", "-print0", "-ls", "-empty", "-not", "-o", "-a", "-and", "-or", "-prune", "-true", "-false", "-readable", "-writable", "-executable", "-nouser", "-nogroup", "-L", "-H", "-P", "-follow", "-xdev", "-mount", "-depth", "-noleaf", "!"],
    wordArgs: ["-name", "-iname", "-path", "-ipath", "-wholename", "-iwholename", "-type", "-xtype", "-maxdepth", "-mindepth", "-size", "-mtime", "-mmin", "-atime", "-amin", "-ctime", "-cmin", "-newer", "-regex", "-iregex", "-perm", "-user", "-group", "-uid", "-gid", "-links", "-samefile", "-inum", "-lname", "-ilname", "-printf"],
  },
  // A repository's own config can run programs (diff drivers, pagers), so only commands that use none of them by default.
  git: {
    sub: {
      status: { flags: "sbuz", long: ["short", "branch", "porcelain", "long", "untracked-files", "ignored", "column", "no-column", "ahead-behind", "no-ahead-behind", "renames", "no-renames", "show-stash", "verbose"] },
      log: { flags: "", arg: "n", long: ["oneline", "graph", "decorate", "no-decorate", "all", "max-count", "since", "until", "after", "before", "author", "committer", "grep", "format", "pretty", "abbrev-commit", "no-merges", "merges", "first-parent", "reverse", "date", "relative-date", "skip", "branches", "tags", "remotes", "no-color"] },
    },
  },
};
SPECS.egrep = SPECS.fgrep = SPECS.grep!;

/** Whether every option is one the command's spec lists. */
function optionsRead(spec: Spec, args: string[]): boolean {
  if (spec.sub) {
    const [name, ...rest] = args;
    const sub = name ? spec.sub[name] : undefined;
    return !!sub && optionsRead(sub, rest);
  }
  let positional = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (!positional && spec.words) {
      if (spec.words.includes(a)) continue;
      if (spec.wordArgs?.includes(a)) {
        i++;
        continue;
      }
      if (a.startsWith("-")) return false;
    }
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
