// Reads a text file or a PDF's text, a window of lines at a time, or an image for a model that can view it.
import { z } from "zod";
import { defineTool } from "./spec.ts";
import { describeImage, isImageName } from "./image.ts";
import { isPdfName, pdfText } from "./pdf.ts";
import { PAGE_NOTE_CHARS, WRAP_CHARS } from "./wrap.ts";

const MAX_LINES = 2000;
const MAX_BYTES = 256 * 1024;

export const read = defineTool({
  name: "read",
  description: "Read a text file, a PDF's text or an image (PNG, JPEG, WebP, GIF). Paths are relative to the task's folder. A long file comes in parts; use offset to continue.",
  schema: z.object({
    path: z.string().min(1),
    offset: z.number().int().min(1).optional().describe("First line to return, from 1"),
    limit: z.number().int().min(1).max(MAX_LINES).optional().describe(`Lines to return (default ${MAX_LINES})`),
  }),
  replay: "safe",
  gate: () => null,
  async run(a, ctx) {
    // The page ends on a whole line inside what a result may hold, so the note that names the next offset is never cut off.
    const from = (a.offset ?? 1) - 1;
    const lines = (path: string, used = 0) => {
      const maxBytes = Math.max(WRAP_CHARS, Math.min(MAX_BYTES, ctx.resultChars) - PAGE_NOTE_CHARS - used);
      return ctx.box.fs({ op: "lines", cwd: ctx.cwd, path, offset: from + 1, limit: a.limit ?? MAX_LINES, maxBytes, wrapBytes: WRAP_CHARS }, ctx.signal);
    };
    let r = await lines(a.path);
    let source = "";
    if (isPdfName(a.path)) {
      const text = await pdfText(ctx, r.path);
      source = `[The text of ${a.path}, also in ${text}]\n`;
      r = await lines(text, source.length);
      if (r.lines.length === r.total && !r.lines.join("").trim()) return { ok: false, output: `${a.path} has no text: its pages are probably scanned images.` };
    }
    if (r.binary || isImageName(a.path)) {
      const about = await describeImage(ctx.box, r.path);
      if (about) return { ok: true, output: about, image: a.path };
    }
    if (r.binary) return { ok: false, output: `${a.path} is a binary file (${r.size} bytes).` };
    if (from >= r.total && from > 0) return { ok: false, output: `${a.path} has ${r.total} lines.` };
    const to = from + r.lines.length;
    const more = to < r.total;
    const text = r.lines.join("\n");
    if (!more && from === 0 && !r.wrapped) return { ok: true, output: source + text };
    // A line longer than a page cannot be paged by lines, so it is cut into pieces that each count as a line.
    const note = r.wrapped ? " Lines too long for a page are shown wrapped." : "";
    return { ok: true, output: `${source}${text}\n[Lines ${from + 1}-${to} of ${r.total}.${note}${more ? ` Continue with offset ${to + 1}.` : ""}]` };
  },
});
