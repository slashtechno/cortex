// Drops nameless, ref-less "generic" wrapper nodes from an accessibility snapshot and re-indents
// their children. Those nodes are layout divs: nothing to read, nothing to click. On real pages
// they're a fifth to a quarter of the snapshot's characters, paid again on every later turn.
export function compactSnapshot(snapshot: string): string {
  const out: string[] = [];
  const removedIndents: number[] = [];
  for (const line of snapshot.split("\n")) {
    const indent = line.length - line.trimStart().length;
    while (removedIndents.length && indent <= removedIndents[removedIndents.length - 1]!) removedIndents.pop();
    if (/^\s*- generic\s*$/.test(line)) {
      removedIndents.push(indent);
      continue;
    }
    out.push(" ".repeat(Math.max(0, indent - 2 * removedIndents.length)) + line.trimStart());
  }
  return out.join("\n");
}
