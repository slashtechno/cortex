// Shows content inline in the chat. The content rides on the tool result's details, which the chat view turns into an artifact card.
import { extname } from "node:path";
import { z } from "zod";
import type { ToolSpec } from "../toolSpec.ts";

const kinds = z.enum(["mermaid", "html", "svg", "markdown"]);
const artifactSchema = z.object({
  kind: kinds.describe("mermaid for diagrams; html, svg or markdown for previews"),
  content: z.string().min(1).describe("The source of the diagram or preview"),
  title: z.string().optional().describe("Shown above it"),
});

export const renderArtifactTool: ToolSpec<typeof artifactSchema> = {
  name: "render_artifact",
  description:
    "Show a diagram or an HTML, SVG or markdown preview inline in the chat. Use it for every mermaid diagram; a ```mermaid code block in a reply is not drawn. It is not saved as a file; to keep something, write it to a file. " +
    "To show an existing image file use render_image.",
  schema: artifactSchema,
  replay: "safe",
  run: async (a) => ({ text: `Rendered ${a.kind}.`, details: { artifact: { artifact: a.kind, content: a.content, title: a.title } } }),
};

const imageSchema = z
  .object({ path: z.string().optional(), url: z.string().url().optional(), title: z.string().optional() })
  .refine((a) => (a.path !== undefined) !== (a.url !== undefined), { message: "Provide exactly one of path (a file in the chat folder) or url (a remote image)." });

const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
// wsrv.nl fetches the image server-side and caps its width, so the page only ever requests a plain image from it.
const PROXY = "https://wsrv.nl/";
const MIME: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".bmp": "image/bmp", ".svg": "image/svg+xml" };

const img = (src: string) => `<img src="${src}" style="max-width:100%;height:auto;display:block;margin:0 auto" />`;

export const renderImageTool: ToolSpec<typeof imageSchema> = {
  name: "render_image",
  description: "Show an image inline in the chat: `path` for a file in the chat folder (max 3MB), or `url` for a remote image (http or https). Provide exactly one.",
  schema: imageSchema,
  replay: "safe",
  run: async (a, ctx) => {
    if (a.url !== undefined) {
      const u = new URL(a.url);
      if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("Only http(s) image URLs are supported.");
      return { text: "Rendered image.", details: { artifact: { artifact: "html", content: img(`${PROXY}?url=${encodeURIComponent(a.url)}&w=1200`), title: a.title ?? a.url } } };
    }
    const fs = ctx.box.fs(ctx.cwd);
    const info = await fs.fileInfo(a.path!);
    if (info.size > MAX_IMAGE_BYTES) throw new Error(`"${a.path}" is ${(info.size / 1_000_000).toFixed(1)}MB, over the 3MB limit.`);
    const bytes = await fs.readBinaryFile(a.path!);
    const mime = MIME[extname(a.path!).toLowerCase()] ?? "application/octet-stream";
    return { text: "Rendered image.", details: { artifact: { artifact: "html", content: img(`data:${mime};base64,${Buffer.from(bytes).toString("base64")}`), title: a.title ?? a.path } } };
  },
};
