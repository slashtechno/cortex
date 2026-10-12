// What the approval policy is asked, and what it answers. policy/modes.ts decides by the session's mode.

export type Mode = "strict" | "auto";

export interface PolicyCall {
  sessionId: string;
  tool: string;
  // human: only a person can do it (CAPTCHA, login), so it always asks.
  // shell: a command in the box. connection-write: a connection call that changes something. connection-read: one that only reads.
  // memory-write: a change to the notes every later chat is told.
  kind: "shell" | "connection-write" | "connection-read" | "memory-write" | "human";
  // One line for the approval card.
  summary: string;
  args: unknown;
  // Names of shell secrets the call asks for; never values.
  secrets?: string[];
}

export type Verdict = { run: true } | { run: false; reason: string };

export interface Policy {
  // `signal` aborts a check in flight, so Stop does not wait for the decision model.
  check(call: PolicyCall, signal?: AbortSignal): Promise<Verdict>;
}
