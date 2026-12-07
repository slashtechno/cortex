// Searches earlier tasks' messages and final replies, instead of loading them.
import { z } from "zod";
import { defineTool } from "./spec.ts";

export const searchChats = defineTool({
  name: "search_chats",
  description: "Search the user's earlier tasks: their messages and the final replies. Returns snippets with a link to each task.",
  schema: z.object({ query: z.string().min(1).max(300), limit: z.number().int().min(1).max(20).optional() }),
  replay: "safe",
  gate: () => null,
  async run(a, ctx) {
    const hits = ctx.services.store.searchChats(a.query, a.limit ?? 8).filter((h) => h.taskId !== ctx.task.id);
    if (!hits.length) return { ok: true, output: "No earlier task matches." };
    return {
      ok: true,
      output: hits.map((h) => `- "${h.taskTitle || "Untitled"}" (/t/${h.taskId}#${h.seq}, ${h.role === "user" ? "the user wrote" : "reply"}): ${h.snippet.replace(/\s+/g, " ")}`).join("\n"),
    };
  },
});
