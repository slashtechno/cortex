// Runs a tool of Cortex or asks the user first, the same way for every agent. A tool itself says what it asks about.
import { isDeepStrictEqual } from "node:util";
import { listConnections, saveConnection } from "../connections/store.ts";
import { answerAgent, askForTool } from "../sessions/asking.ts";
import type { Approval, Item } from "../sessions/items.ts";
import { sendMessage } from "../sessions/runs.ts";
import { getSession, interruptedApprovals, type Session, saveItem } from "../sessions/store.ts";
import { toolsFor } from "./list.ts";
import type { Tool } from "./tool.ts";

type Action = NonNullable<Approval["action"]>;

/**
 * Uses a tool for an agent, or asks the user first. An answer can take days and an agent gives up on a tool
 * after minutes, so the agent is told to go on, and Cortex does the thing itself once it is allowed.
 */
export async function useTool(session: Session, name: string, given: unknown): Promise<string> {
  const tool = findTool(session, name);
  const input = tool.parse(given);
  const auto = session.mode === "auto";
  const approval = await tool.asks?.(input as never, session);
  if (!approval || (auto && tool.allowed)) return tool.run(input as never, session);
  const id = askForTool(session.id, {
    ...approval,
    action: { tool: tool.name, input, rule: tool.rule },
  });
  return `Waiting for the user, who has been asked. Nothing has happened yet: Cortex does it once they allow it, and the result comes as a message. Do what does not depend on it, then end your reply. If it is out of date before they answer, use withdraw_request with ${id}.`;
}

/**
 * Answers an approval, whether an agent waits on it or Cortex is to do the thing itself. always is for the
 * tool of a connection, which then no longer asks in Auto.
 */
export async function answerApproval(item: Item, allowed: boolean, always = false) {
  if (item.type !== "approval" || item.data.answer !== "waiting")
    throw new Error("That was already answered");
  if (answerAgent(item, allowed)) return;
  const { action, site, title } = item.data;
  if (site && allowed) throw new Error("Only a click in that browser can allow a site");
  if (!action && !site) throw new Error("The agent is no longer waiting for this");
  // Written down first: a second tap or a restart must not do it twice.
  const answered = { ...item.data, answer: allowed ? ("allowed" as const) : ("refused" as const) };
  saveItem({ ...item, data: { ...answered, doing: allowed } });
  if (allowed && always && action?.rule) {
    const { connection: id, tool } = action.rule;
    const connection = listConnections(getSession(item.session_id).user_id).find((one) => one.id === id);
    if (connection) saveConnection({ ...connection, rules: { ...connection.rules, [tool]: "allow" } });
  }
  const result = allowed ? await perform(item.session_id, action!) : "The user refused this.";
  sendMessage(item.session_id, `${title}\n\n${result}`, { from: "Cortex" });
  saveItem({ ...item, data: answered });
}

/** After a restart nobody knows whether these happened, and doing them again could do them twice. */
export function reportInterrupted() {
  for (const item of interruptedApprovals()) {
    const result =
      "The user allowed this, and Cortex was restarted while it did it. Check whether it happened.";
    sendMessage(item.session_id, `${item.data.title}\n\n${result}`, { from: "Cortex" });
    saveItem({ ...item, data: { ...item.data, doing: false } });
  }
}

async function perform(sessionId: string, { tool: name, rule, input }: Action) {
  try {
    const session = getSession(sessionId);
    const tool = findTool(session, name, rule);
    return `The user allowed this. ${await tool.run(tool.parse(input) as never, session)}`;
  } catch (error) {
    return `The user allowed this, but it did not work: ${(error as Error).message}`;
  }
}

/** A connection's tool is found by its rule, because another connection can have got its name since. */
function findTool(session: Session, name: string, rule?: Tool["rule"]): Tool {
  const tool = toolsFor(session).find((tool) =>
    rule ? isDeepStrictEqual(tool.rule, rule) : tool.name === name,
  );
  if (!tool) throw new Error(`There is no tool ${name} any more.`);
  return tool;
}
