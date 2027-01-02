// What Cortex needs from an agent. claude.ts knows Claude Code, and agent.ts any other.
import type { Account } from "../accounts/store.ts";
import type { LiveBox } from "../boxes/live.ts";
import type { Ask, Step } from "../sessions/items.ts";

export type Engine = {
  start(run: Run): Agent;
};

export type Command = { env: Record<string, string>; command: string[] };

/** What an agent needs to know, whoever talks to it. */
export type Setup = {
  sessionId: string;
  account: Account;
  model: string;
  mode: "ask" | "auto";
  /** One of the modes that an agent of the user's has of its own. Null for its usual one. */
  agentMode: string | null;
  folder: string;
  box: LiveBox;
  /** How long an agent that does not say what still runs stays open after its last word, in minutes. */
  quiet: number;
  /** Lets the agent use Cortex's tools and models, and says which session is asking. */
  token: string;
  /** The conversation to go on with, or null to start one. */
  agentId: string | null;
  /** Added to the agent's own instructions. */
  instructions: string;
};

/** What an agent does when a message starts with "/" and this name. */
export type SlashCommand = { name: string; description: string };

export type Run = Setup & {
  /** After an edit: the last thing in that conversation to keep. */
  agentPoint: string | null;
  /** The message to send, or null to carry on with what was cut off. */
  prompt: string | null;
  on(event: AgentEvent): void;
  /** The instructions as they are now, unless the agent was told exactly these. For one that has no place for them. */
  untold(): string;
  /** The user chose another model or mode meanwhile, so messages that wait are for a new agent. */
  outdated(): boolean;
  /** Runs before a later message starts new work, so that its changes to files can be undone. */
  before(id: number): Promise<void>;
  /** Asks the user. False means no. */
  ask(deed: Ask): Promise<boolean>;
};

/** What becomes a row of the chat. */
export type ChatEvent =
  | { type: "text" | "thinking"; key: string; text: string; point?: string } // the whole text so far
  | { type: "step"; step: Step }
  | { type: "note"; text: string; error?: boolean };

/** For an agent that only goes on when it is told something. */
export const interrupted = "You were interrupted. Check what was already done, then carry on.";

export const isForChat = (event: AgentEvent): event is ChatEvent =>
  ["text", "thinking", "step", "note"].includes(event.type);

export type AgentEvent =
  | ChatEvent
  | { type: "started"; agentId: string }
  | { type: "accepted" } // the agent has the prompt
  | { type: "steered"; id: number } // it has this message, which came while it worked
  | { type: "background"; only: boolean } // it has replied, and waits for something it started
  | { type: "open" } // it has replied, and cannot say whether something still runs
  | { type: "told"; instructions: string } // it got what untold() gave
  | { type: "commands"; commands: SlashCommand[] }
  | { type: "title"; title: string }; // what the agent calls the conversation

export type Agent = {
  /** Adds a message while the agent works. It may come too late, so only "steered" says that it arrived. */
  steer(id: number, text: string): void;
  stop(): void;
  /** Ends when the agent has finished. Fails with ConnectionLost if it was cut off. */
  done: Promise<void>;
};

/** The agent does not have the conversation any more, for example because the box was made anew. */
export class ConversationGone extends Error {}

/** The account does not work in this box until the user has signed in or installed the agent. Says what the agent said. */
export class NotSignedIn extends Error {}

/** The line to the box broke. What the agent was doing can be carried on. */
export class ConnectionLost extends Error {}
