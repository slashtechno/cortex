// What Cortex needs from an agent. claude.ts and fx.ts are the only files that know a particular one.
import type { Account } from "../accounts/store.ts";
import type { LiveBox } from "../boxes/live.ts";
import type { Step } from "../sessions/items.ts";

export type Engine = { start(run: Run): Agent };

export type Run = {
  sessionId: string;
  account: Account;
  model: string;
  mode: "strict" | "auto";
  folder: string;
  box: LiveBox;
  /** Lets the agent use Cortex's tools and models, and says which session is asking. */
  token: string;
  /** The conversation to go on with, or null to start one. */
  agentId: string | null;
  /** After an edit: the last thing in that conversation to keep. */
  agentPoint: string | null;
  /** The message to send, or null to carry on with what was cut off. */
  prompt: string | null;
  /** Added to the agent's own instructions. */
  instructions: string;
  on(event: AgentEvent): void;
  /** Asks the user. False means no. */
  ask(title: string, detail: string): Promise<boolean>;
};

export type AgentEvent =
  | { type: "started"; agentId: string }
  | { type: "accepted" } // the agent has the prompt
  | { type: "text" | "thinking"; key: string; text: string; point?: string } // the whole text so far
  | { type: "step"; step: Step }
  | { type: "note"; text: string; error?: boolean }
  | { type: "title"; title: string } // what the agent calls the conversation
  | { type: "signIn" }; // the account is not signed in in this box

export type Agent = {
  /** Adds a message while the agent works. False if it was too late. */
  steer(text: string): Promise<boolean>;
  stop(): void;
  /** Ends when the agent has finished. Fails with ConnectionLost if it was cut off. */
  done: Promise<void>;
};

/** The line to the box broke. What the agent was doing can be carried on. */
export class ConnectionLost extends Error {}
