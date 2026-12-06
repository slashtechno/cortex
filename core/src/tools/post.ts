// Posts to the Updates thread; offered only to Updates runs.
import { z } from "zod";
import { defineTool } from "./spec.ts";
import { kindOf } from "../wakes/index.ts";

export const post = defineTool({
  name: "post",
  description: "Post a short update to the user's Updates thread, in Markdown. One post per wake worth reporting; link a task as [title](/t/<id>).",
  schema: z.object({ text: z.string().min(1).max(4000), wake: z.string().optional().describe("The id of the wake this post is about") }),
  kinds: ["updates"],
  gate: () => null,
  async run(a, ctx) {
    const { store } = ctx.services;
    // Without a wake id, the post is about the latest wake that started the run.
    const notice = a.wake ? undefined : store.events(ctx.task.id).findLast((e) => e.type === "notice" && !!e.data.wake);
    const id = a.wake ?? (notice?.type === "notice" ? notice.data.wake?.id : undefined);
    const w = id ? store.wake(id) : null;
    const ref = notice?.type === "notice" ? notice.data.wake : undefined;
    store.append(ctx.task.id, "post", {
      text: a.text.trim(),
      label: w ? kindOf(w) : (ref?.kind ?? "note"),
      title: w?.title ?? ref?.title ?? "Updates",
      ...(id && (w || ref) ? { wakeId: id } : {}),
      notify: w?.notify ?? true,
    });
    return { ok: true, output: "Posted." };
  },
});
