// Writes a whole file, creating folders as needed. Writing the same content twice is harmless, so it replays.
import { z } from "zod";
import { defineTool } from "./spec.ts";

export const write = defineTool({
  name: "write",
  description: "Create or overwrite a file with the given content. Paths are relative to the task's folder; missing folders are created.",
  schema: z.object({ path: z.string().min(1), content: z.string() }),
  replay: "safe",
  gate: (a) => ({ kind: "write", summary: a.path }),
  async run(a, ctx) {
    const r = await ctx.box.fs({ op: "write", cwd: ctx.cwd, path: a.path, content: a.content }, ctx.signal);
    return { ok: true, output: `${r.created ? "Created" : "Wrote"} ${a.path} (${r.size} bytes)`, filesChanged: [r.path] };
  },
});
