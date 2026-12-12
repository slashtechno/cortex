// Replaces one exact, unique piece of text in a file.
import { z } from "zod";
import { defineTool } from "./spec.ts";

// The file is held whole in core; OpenHands' editor stops at the same size, and bash edits past it.
const MAX_BYTES = 10 * 1024 * 1024;

// Counted by position, so a common old_text in a large file allocates nothing per match.
function count(text: string, part: string): number {
  let n = 0;
  for (let i = text.indexOf(part); i >= 0; i = text.indexOf(part, i + part.length)) n++;
  return n;
}

export const edit = defineTool({
  name: "edit",
  description: "Replace one exact piece of text in a file. old_text must appear exactly once; include enough surrounding lines to make it unique.",
  schema: z.object({ path: z.string().min(1), old_text: z.string().min(1), new_text: z.string() }),
  gate: (a) => ({ kind: "write", summary: a.path }),
  async run(a, ctx) {
    const r = await ctx.box.fs({ op: "read", cwd: ctx.cwd, path: a.path, maxBytes: MAX_BYTES }, ctx.signal);
    if (r.binary) return { ok: false, output: `${a.path} is a binary file.` };
    if (r.truncated) return { ok: false, output: `${a.path} is larger than ${MAX_BYTES / 1024 ** 2} MB; use bash to change it.` };
    const n = count(r.text, a.old_text);
    if (n === 0) return { ok: false, output: `old_text was not found in ${a.path}. Read the file and copy the text exactly.` };
    if (n > 1) return { ok: false, output: `old_text appears ${n} times in ${a.path}. Include more surrounding text so it matches once.` };
    const i = r.text.indexOf(a.old_text);
    const next = r.text.slice(0, i) + a.new_text + r.text.slice(i + a.old_text.length);
    const w = await ctx.box.fs({ op: "write", cwd: ctx.cwd, path: a.path, content: next }, ctx.signal);
    return { ok: true, output: `Edited ${a.path}`, filesChanged: [w.path] };
  },
});
