// Reads a text file, a window of lines at a time, or an image for a model that can view it.
import { z } from "zod";
import { defineTool } from "./spec.ts";
import { describeImage, isImageName } from "./image.ts";
import { PAGE_NOTE_CHARS, WRAP_CHARS } from "./wrap.ts";

const MAX_LINES = 2000;
const MAX_BYTES = 256 * 1024;

export const read = defineTool({
  name: "read",
  description: `Read a text file or an image (PNG, JPEG, WebP, GIF); an image is viewed in the next step only, so read it again to look again. Paths are relative to the task's folder. Returns up to ${MAX_LINES} lines; use offset to continue.`,
  schema: z.object({
    path: z.string().min(1),
    offset: z.number().int().min(1).optional().describe("First line to return, from 1"),
    limit: z.number().int().min(1).max(MAX_LINES).optional().describe(`Lines to return (default ${MAX_LINES})`),
  }),
  replay: "safe",
  gate: () => null,
  async run(a, ctx) {
    // The page ends on a whole line inside what a result may hold, so the note that names the next offset is never cut off.
    const maxBytes = Math.max(WRAP_CHARS, Math.min(MAX_BYTES, ctx.resultChars) - PAGE_NOTE_CHARS);
    const from = (a.offset ?? 1) - 1;
    const r = await ctx.box.fs({ op: "lines", cwd: ctx.cwd, path: a.path, offset: from + 1, limit: a.limit ?? MAX_LINES, maxBytes, wrapBytes: WRAP_CHARS }, ctx.signal);
    if (r.binary || isImageName(a.path)) {
      const about = await describeImage(ctx.box, r.path);
      if (about) return { ok: true, output: about, image: a.path };
    }
    if (r.binary) return { ok: false, output: `${a.path} is a binary file (${r.size} bytes).` };
    if (from >= r.total && from > 0) return { ok: false, output: `${a.path} has ${r.total} lines.` };
    const to = from + r.lines.length;
    const more = to < r.total;
    const text = r.lines.join("\n");
    if (!more && from === 0 && !r.wrapped) return { ok: true, output: text };
    // A line longer than a page cannot be paged by lines, so it is cut into pieces that each count as a line.
    const note = r.wrapped ? " Lines too long for a page are shown wrapped." : "";
    return { ok: true, output: `${text}\n[Lines ${from + 1}-${to} of ${r.total}.${note}${more ? ` Continue with offset ${to + 1}.` : ""}]` };
  },
});
