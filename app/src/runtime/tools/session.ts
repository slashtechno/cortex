// Tools about the chat itself rather than the world: its title, and giving up cleanly when unattended.
import { z } from "zod";
import type { RuntimeHost } from "../port.ts";
import type { ToolSpec } from "../toolSpec.ts";

export const SET_TITLE = "set_title";
export const REPORT_BLOCKED = "report_blocked";

const titleSchema = z.object({ title: z.string().min(1).max(80) });

export function setTitleTool(host: RuntimeHost): ToolSpec<typeof titleSchema> {
  return {
    name: SET_TITLE,
    description: "Name this chat in at most six words. Call it once, on your first turn, alongside your first real action. Never call it again.",
    schema: titleSchema,
    replay: "safe",
    run: async (a, ctx) => {
      host.setTitle(ctx.sessionId, a.title.trim());
      return { text: "Title set." };
    },
  };
}

const blockedSchema = z.object({ reason: z.string().min(1).describe("What you need and why you could not continue without it") });

export function reportBlockedTool(host: RuntimeHost): ToolSpec<typeof blockedSchema> {
  return {
    name: REPORT_BLOCKED,
    description:
      "Tell the user you cannot make progress and have found no alternative, for example a call you may not run unattended is the only way forward. " +
      "Ends your work and sends them a notification. Use it only after trying other approaches.",
    schema: blockedSchema,
    replay: "safe",
    run: async (a, ctx) => {
      host.notify(ctx.sessionId, "blocked", a.reason);
      return { text: "The user has been notified.", terminate: true };
    },
  };
}
