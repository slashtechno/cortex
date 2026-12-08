// Finds earlier chats, in this project or all, and reads one, instead of loading them into every task.
import { MARK, byMeaningOnly, type ChatHit } from "@cortex/shared";
import { z } from "zod";
import { MAX_HITS, MAX_QUERY } from "../search/index.ts";
import { defineTool } from "./spec.ts";

const day = (at: number) => new Date(at).toISOString().slice(0, 10);
const marked = (s: string) => s.replaceAll(MARK.open, "[").replaceAll(MARK.close, "]").replace(/\s+/g, " ").trim();
const line = (h: ChatHit) =>
  `- "${h.taskTitle || "Untitled"}" in ${h.projectName}, ${day(h.at)} (/t/${h.taskId}${h.seq === null ? "" : `#${h.seq}`}${h.role ? `, ${h.role === "user" ? "the user wrote" : "reply"}` : ", title"}${byMeaningOnly(h) ? ", close in meaning" : ""})${h.snippet ? `: ${marked(h.snippet)}` : ""}`;

export const searchChats = defineTool({
  name: "search_chats",
  description:
    "Search the user's other chats, in every project or only this one: their messages and final replies, by words, near spellings, titles and, when a search model is set, meaning. Returns each chat's best match with a /t/<id> link; read one with read_chat.",
  schema: z.object({
    query: z.string().min(1).max(MAX_QUERY),
    project: z.enum(["this", "all"]).default("all").describe('"this" for this project only'),
    limit: z.number().int().min(1).max(MAX_HITS).default(8),
  }),
  replay: "safe",
  gate: () => null,
  async run(a, ctx) {
    const scope = { projectId: a.project === "this" ? ctx.task.projectId : null, excludeTaskId: ctx.task.id };
    const { hits } = await ctx.services.search.search(a.query, scope, a.limit);
    return { ok: true, output: hits.length ? hits.map(line).join("\n") : "No other chat matches." };
  },
});

/** A chat id from an id or a /t/<id> link, with or without the site, a #seq or Markdown around it. */
const chatId = (ref: string) => ref.match(/\/t\/([\w-]+)/)?.[1] ?? ref.trim();

export const readChat = defineTool({
  name: "read_chat",
  description: "Read another chat's messages and final replies, oldest first. Takes its id or a /t/<id> link, such as one from search_chats or one the user pasted.",
  schema: z.object({
    task: z.string().min(1).max(500).describe("The chat's id or /t/<id> link"),
    from: z.number().int().min(0).optional().describe("The [number] to start at, to read on"),
  }),
  replay: "safe",
  gate: () => null,
  async run(a, ctx) {
    const id = chatId(a.task);
    const chat = ctx.services.search.read(id, a.from);
    if (!chat) return { ok: false, output: `There is no chat ${id}.` };
    const head = `"${chat.title || "Untitled"}" in ${chat.projectName} (/t/${id})`;
    if (!chat.docs.length) return { ok: true, output: `${head}\n\nNo messages${a.from ? ` from ${a.from} on` : ""}.` };
    // A page fits what one result may hold, so another project's chat is spilled into this task's folder only when one message alone is longer.
    const more = (seq: number) => `\n[More follows: read_chat with from ${seq}]`;
    const lines: string[] = [head, ""];
    let size = head.length + 1;
    for (const [i, d] of chat.docs.entries()) {
      const l = `[${d.seq}] ${d.role === "user" ? "user" : "reply"}, ${day(d.at)}: ${d.text}`;
      if (i > 0 && size + l.length + 1 + more(d.seq).length > ctx.resultChars) {
        lines.push(more(d.seq).slice(1));
        break;
      }
      lines.push(l);
      size += l.length + 1;
    }
    return { ok: true, output: lines.join("\n") };
  },
});
