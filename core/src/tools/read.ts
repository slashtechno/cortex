// Reads a text file, a window of lines at a time, or an image for a model that can view it.
import { z } from "zod";
import { defineTool } from "./spec.ts";
import { describeImage, isImageName } from "./image.ts";

const MAX_LINES = 2000;
const MAX_BYTES = 256 * 1024;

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
    const r = await ctx.box.fs({ op: "read", cwd: ctx.cwd, path: a.path, maxBytes: MAX_BYTES * 4 }, ctx.signal);
    if (r.binary || isImageName(a.path)) {
      const about = await describeImage(ctx.box, r.path);
      if (about) return { ok: true, output: about, image: a.path };
    }
    if (r.binary) return { ok: false, output: `${a.path} is a binary file (${r.size} bytes).` };
    const lines = r.text.split("\n");
    if (lines.at(-1) === "" && !r.truncated) lines.pop();
    const from = (a.offset ?? 1) - 1;
    let shown = lines.slice(from, from + (a.limit ?? MAX_LINES));
    while (shown.length > 1 && shown.join("\n").length > MAX_BYTES) shown = shown.slice(0, Math.floor(shown.length / 2));
    const to = from + shown.length;
    const more = to < lines.length || r.truncated;
    const text = shown.join("\n");
    if (!more && from === 0) return { ok: true, output: text };
    const total = r.truncated ? `more than ${lines.length}` : String(lines.length);
    return { ok: true, output: `${text}\n[Lines ${from + 1}-${to} of ${total}.${more ? ` Continue with offset ${to + 1}.` : ""}]` };
  },
});
