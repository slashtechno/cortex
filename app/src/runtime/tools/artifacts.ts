// Shows content inline in the chat. The content rides on the tool result's details, which the chat view turns into an artifact card.
import { extname } from "node:path";
import { ArtifactKind } from "@cortex/shared";
import { z } from "zod";
import type { ToolContext, ToolResult, ToolSpec } from "../toolSpec.ts";

const ID = z.string().min(1).max(60).optional().describe("Omit to create a new artifact. Pass the id of an existing one (from a render result or list_artifacts) to replace it.");

const describeAll = (all: Awaited<ReturnType<ToolContext["artifacts"]>>) => (all.length ? all.map((a) => `${a.id} · ${a.kind} · ${a.title ?? "untitled"}`).join("\n") : "none");

// A new artifact gets a short id of its own; an id the chat does not have is an error, not a silent create.
async function claimId(id: string | undefined, ctx: ToolContext): Promise<{ key: string; created: boolean } | { error: ToolResult }> {
  const all = await ctx.artifacts();
  if (id === undefined) {
    let key: string;
    do key = crypto.randomUUID().slice(0, 8);
    while (all.some((a) => a.id === key));
    return { key, created: true };
  }
  if (all.some((a) => a.id === id)) return { key: id, created: false };
  return { error: { isError: true, text: `No artifact with id "${id}". This chat's artifacts:\n${describeAll(all)}\nOmit id to create a new one.` } };
}

const rendered = (what: string, key: string, created: boolean) => `${created ? "Rendered" : "Updated"} ${what}, id "${key}". Render with this id to replace it.`;

const artifactSchema = z
  .object({
    kind: ArtifactKind.describe("mermaid for diagrams; html, svg or markdown for previews"),
    content: z.string().min(1).optional().describe("The source of the diagram or preview"),
    path: z.string().min(1).optional().describe("A file in the chat folder holding the source, for anything long"),
    title: z.string().optional().describe("Shown above it"),
    id: ID,
  })
  .refine((a) => (a.content !== undefined) !== (a.path !== undefined), { message: "Provide exactly one of content (the source) or path (a file holding it)." });

const MAX_ARTIFACT_BYTES = 1_000_000;

export const renderArtifactTool: ToolSpec<typeof artifactSchema> = {
  name: "render_artifact",
  description:
    "Show a diagram or an HTML, SVG or markdown preview inline in the chat. Use it for every mermaid diagram; a ```mermaid code block in a reply is not drawn. " +
    "Pass the source as `content`, or write it to a file and pass `path`: the file is read when you call this, and later edits to it do not change what is shown. " +
    "Markdown typesets math written as $$..$$ (inline or on its own lines), \\(..\\) or \\[..\\]; a single $ is plain text.",
  schema: artifactSchema,
  replay: "safe",
  run: async (a, ctx) => {
    const claim = await claimId(a.id, ctx);
    if ("error" in claim) return claim.error;
    if (a.path !== undefined) {
      const size = (await ctx.box.fs(ctx.cwd).fileInfo(a.path)).size;
      if (size > MAX_ARTIFACT_BYTES) throw new Error(`"${a.path}" is ${(size / 1_000_000).toFixed(1)}MB, over the 1MB limit.`);
    }
    const content = a.content ?? (await ctx.box.fs(ctx.cwd).readTextFile(a.path!));
    // A path or a stand-in word in `content` would otherwise render as text and report success.
    if ((a.kind === "html" || a.kind === "svg") && !content.includes("<"))
      return { isError: true, text: `That ${a.kind} has no markup: "${content.slice(0, 80)}". Pass the markup as content, or write it to a file and pass path.` };
    if (content.length > MAX_ARTIFACT_BYTES) throw new Error(`The source is ${(content.length / 1_000_000).toFixed(1)}M characters, over the 1M limit.`);
    return { text: rendered(a.kind, claim.key, claim.created), details: { artifact: { artifact: a.kind, content, title: a.title, key: claim.key } } };
  },
};

const imageSchema = z
  .object({ path: z.string().optional(), url: z.string().url().optional(), title: z.string().optional(), id: ID })
  .refine((a) => (a.path !== undefined) !== (a.url !== undefined), { message: "Provide exactly one of path (a file in the chat folder) or url (a remote image)." });

const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
// wsrv.nl fetches the image server-side and caps its width, so the page only ever requests a plain image from it.
const PROXY = "https://wsrv.nl/";
const MIME: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".bmp": "image/bmp", ".svg": "image/svg+xml" };

export const renderImageTool: ToolSpec<typeof imageSchema> = {
  name: "render_image",
  description: "Show an image inline in the chat: `path` for a file in the chat folder (max 3MB), or `url` for a remote image (http or https). Provide exactly one.",
  schema: imageSchema,
  replay: "safe",
  run: async (a, ctx) => {
    const claim = await claimId(a.id, ctx);
    if ("error" in claim) return claim.error;
    const done = (content: string, fallbackTitle: string) => ({
      text: rendered("image", claim.key, claim.created),
      // A replacement keeps the name the artifact already has unless it is given a new one.
      details: { artifact: { artifact: "image", content, title: a.title ?? (claim.created ? fallbackTitle : undefined), key: claim.key } },
    });
    if (a.url !== undefined) {
      const u = new URL(a.url);
      if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("Only http(s) image URLs are supported.");
      return done(`${PROXY}?url=${encodeURIComponent(a.url)}&w=1200`, a.url);
    }
    const fs = ctx.box.fs(ctx.cwd);
    const info = await fs.fileInfo(a.path!);
    if (info.size > MAX_IMAGE_BYTES) throw new Error(`"${a.path}" is ${(info.size / 1_000_000).toFixed(1)}MB, over the 3MB limit.`);
    const bytes = await fs.readBinaryFile(a.path!);
    const mime = MIME[extname(a.path!).toLowerCase()] ?? "application/octet-stream";
    return done(`data:${mime};base64,${Buffer.from(bytes).toString("base64")}`, a.path!);
  },
};

const deleteSchema = z.object({ id: z.string().min(1).describe("The id of the artifact, from a render result or list_artifacts.") });

export const deleteArtifactTool: ToolSpec<typeof deleteSchema> = {
  name: "delete_artifact",
  description: "Remove an artifact from the chat's artifacts. It stays in your own history.",
  schema: deleteSchema,
  replay: "safe",
  run: async (a, ctx) => {
    const all = await ctx.artifacts();
    if (!all.some((x) => x.id === a.id)) return { isError: true, text: `No artifact with id "${a.id}". This chat's artifacts:\n${describeAll(all)}` };
    return { text: `Deleted artifact "${a.id}".`, details: { artifactHide: a.id } };
  },
};

export const listArtifactsTool: ToolSpec = {
  name: "list_artifacts",
  description: "List this chat's artifacts: the id, kind and title of each. Use it to find the id of one to replace or delete.",
  schema: z.object({}),
  replay: "safe",
  run: async (_a, ctx) => ({ text: JSON.stringify(await ctx.artifacts()) }),
};
