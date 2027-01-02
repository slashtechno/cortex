// What an agent is told: a message, or with it the chat so far.
import { interrupted } from "../engines/engine.ts";
import type { UserItem } from "./items.ts";
import { listItems, type Session } from "./store.ts";
import { transcript } from "./transcript.ts";

/** The text for the agent, or null when there is nothing new and it should carry on. */
export function promptFor({ id, agent_id }: Session, first?: UserItem): string | null {
  if (!first && agent_id) return null;
  const text = first ? asPrompt(first.data) : interrupted;
  if (agent_id) return text;
  // Also what the agent before did after this message came. What is unsent follows by itself.
  const earlier = listItems(id).filter((item) => item.type !== "user" || item.data.sent);
  if (earlier.length === 0) return text;
  return `This continues an earlier conversation, without what its steps gave back:\n\n${transcript(earlier, "short")}\n\n---\n\nThe next message:\n\n${text}`;
}

/**
 * Says who a message is from, so that an agent does not take another one's word for the user's. A command, such as
 * "/compact", has to come first.
 */
export function asPrompt({ text, from }: UserItem["data"]) {
  if (!from) return text;
  return text.startsWith("/") ? `${text}\n\n(From ${from})` : `From ${from}:\n\n${text}`;
}
