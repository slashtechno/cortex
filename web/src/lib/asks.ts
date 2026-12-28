// What an approval card asks and the verb on its button, by the kind of call, and the rule it may offer.
import { connectionTool, mailCall, type ConnectionSummary, type MailVerb, type ToolItem } from "@cortex/shared";
import { messageChange } from "./messages.ts";

export type Ask = { title: string; verb: string };

const ASKS: Record<string, Ask> = {
  bash: { title: "Run this command", verb: "Run" },
  write: { title: "Write this file", verb: "Write" },
  edit: { title: "Edit this file", verb: "Edit" },
  forget: { title: "Forget this memory", verb: "Forget" },
  skill_write: { title: "Suggest this skill", verb: "Suggest" },
  schedule: { title: "Schedule this", verb: "Schedule" },
  message_task: { title: "Message another task", verb: "Send" },
  browser: { title: "Take this browser step", verb: "Allow" },
  user_browser: { title: "Take this step in your browser", verb: "Allow" },
};
const SCHEDULE_VERB: Record<string, string> = { pause: "Pause", resume: "Resume", run: "Run", delete: "Delete" };
const MAIL: Record<MailVerb, Ask> = {
  send: { title: "Send this email", verb: "Send" },
  draft: { title: "Save this draft", verb: "Save draft" },
  deliver_to_self: { title: "Put this in your Inbox", verb: "Put in Inbox" },
};

/** `connections`: for what the user calls the one a call goes through. */
export function askOf(t: Pick<ToolItem, "tool" | "args" | "target">, connections?: ConnectionSummary[]): Ask {
  if (t.target?.grant) return { title: `Use ${t.target.site} in ${t.target.browser ?? "your browser"}`, verb: "Allow" };
  const mail = mailCall(t);
  if (mail) return MAIL[mail.verb];
  const messages = messageChange(t, connections);
  if (messages) return { title: messages.title, verb: "Approve" };
  // An app outlives the run and restarts if it exits, which the command alone does not say.
  if (t.tool === "bash" && t.args.name) return { title: `Start the app ${t.args.name}`, verb: "Start" };
  if (t.tool === "bash" && t.args.background) return { title: "Run this in the background", verb: "Run" };
  if (t.tool === "job" && t.args.app) {
    const verb = t.args.action === "delete" ? "Delete" : t.args.action === "start" ? "Start" : "Stop";
    return { title: `${verb} the app ${t.args.app}${verb === "Delete" ? " and its files" : ""}`, verb };
  }
  // Where a memory would load is part of what is approved; unset means this project, as the tool defaults.
  if (t.tool === "remember") return { title: t.args.scope === "everywhere" ? "Suggest a memory for every task" : "Suggest a memory for this project", verb: "Suggest" };
  if (t.tool === "user_browser" && t.target?.browser) return { title: `Take this step in ${t.target.browser}`, verb: "Allow" };
  // A connection's tool by its own name: "mcp__notion__update_page" asks "Update page in Notion".
  const c = connectionTool(t.tool, connections);
  if (c) {
    const op = c.tool.replace(/[_-]+/g, " ");
    return { title: `${op[0]!.toUpperCase()}${op.slice(1)} in ${c.name}`, verb: "Approve" };
  }
  if (t.tool === "schedule_edit") {
    const verb = SCHEDULE_VERB[String(t.args.action)] ?? "Change";
    return { title: verb === "Run" ? "Run this schedule now" : `${verb} this schedule`, verb };
  }
  return ASKS[t.tool] ?? { title: `Use ${t.tool}`, verb: "Approve" };
}

// Words a rule pattern keeps as typed: no quotes, globs, expansions or operators, so the pattern equals the parsed command.
const PLAIN = /^[\w@%+=:,./-]+( +[\w@%+=:,./-]+)*$/;

/** Whether an approval may offer to set the connection's tool to Allow: only where that setting would have let the call run. */
export const toolOffer = (t: Pick<ToolItem, "tool" | "gate">): boolean => !!connectionTool(t.tool) && (t.gate?.by === "connection" || t.gate?.by === "reviewer");

/** The exact-command allow rule an approval may offer: only for one plain command the reviewer held. */
export function ruleOffer(t: Pick<ToolItem, "tool" | "args" | "gate">): string | null {
  if (t.tool !== "bash" || t.gate?.by !== "reviewer") return null;
  const command = String(t.args.command ?? "").trim();
  return PLAIN.test(command) ? command.replace(/ +/g, " ") : null;
}
