// Reads a text file, a window of lines at a time, or an image for a model that can view it.
import { z } from "zod";
import { defineTool } from "./spec.ts";
import { describeImage, isImageName } from "./image.ts";
import { WRAP_CHARS, wrapLines } from "./wrap.ts";

const MAX_LINES = 2000;
const MAX_BYTES = 256 * 1024;
const REACH_BYTES = MAX_BYTES * 4;
// Room for the note that names the lines shown.
const NOTE_CHARS = 400;

export const read = defineTool({
  name: "read",
  description: `Read a text file or an image (PNG, JPEG, WebP, GIF). Paths are relative to the task's folder. Returns up to ${MAX_LINES} lines; use offset to continue.`,
  schema: z.object({
    path: z.string().min(1),
    offset: z.number().int().min(1).optional().describe("First line to return, from 1"),
    limit: z.number().int().min(1).max(MAX_LINES).optional().describe(`Lines to return (default ${MAX_LINES})`),
  }),
  replay: "safe",
  gate: () => null,
  async run(a, ctx) {
    const r = await ctx.box.fs({ op: "read", cwd: ctx.cwd, path: a.path, maxBytes: REACH_BYTES }, ctx.signal);
    if (r.binary || isImageName(a.path)) {
      const about = await describeImage(ctx.box, r.path);
      if (about) return { ok: true, output: about, image: a.path };
    }
    if (r.binary) return { ok: false, output: `${a.path} is a binary file (${r.size} bytes).` };
    const plain = r.text.split("\n");
    if (plain.at(-1) === "" && !r.truncated) plain.pop();
    // The page ends on a whole line inside what a result may hold, so the note that names the next offset is never cut off.
    const budget = Math.max(WRAP_CHARS, Math.min(MAX_BYTES, ctx.resultChars) - NOTE_CHARS);
    // A line longer than a page cannot be paged by lines, so such a file is read wrapped.
    const wrapped = plain.some((l) => l.length > budget);
    const lines = wrapped ? wrapLines(plain.join("\n")).split("\n") : plain;
    const from = (a.offset ?? 1) - 1;
    const beyond = `read reaches the first ${REACH_BYTES} bytes of a file, and this one is ${r.size}. Use bash for the rest, such as tail -c +${REACH_BYTES + 1} <file> | head -c 50000.`;
    if (from >= lines.length && from > 0) return { ok: false, output: r.truncated ? beyond : `${a.path} has ${lines.length} lines.` };
    const shown: string[] = [];
    let size = 0;
    for (const l of lines.slice(from, from + (a.limit ?? MAX_LINES))) {
      if (shown.length && size + l.length + 1 > budget) break;
      shown.push(l);
      size += l.length + 1;
    }
    const to = from + shown.length;
    const more = to < lines.length;
    const text = shown.join("\n");
    if (!more && from === 0 && !wrapped && !r.truncated) return { ok: true, output: text };
    const total = r.truncated ? `more than ${lines.length}` : String(lines.length);
    const note = wrapped ? ` Lines over ${WRAP_CHARS} characters are shown wrapped.` : "";
    return { ok: true, output: `${text}\n[Lines ${from + 1}-${to} of ${total}.${note}${more ? ` Continue with offset ${to + 1}.` : r.truncated ? ` ${beyond}` : ""}]` };
  },
});
