// What a chat is made of. What every agent does is turned into these, and the web app shows nothing else.

export type Item = { id: number; session_id: string; created_at: number } & ItemContent;

export type UserItem = Extract<Item, { type: "user" }>;
export type ApprovalItem = Extract<Item, { type: "approval" }>;
export type QuestionItem = Extract<Item, { type: "question" }>;

export type ItemContent =
  | { type: "user"; data: UserMessage }
  | { type: "text"; data: { text: string; point?: string } }
  | { type: "thinking"; data: { text: string } }
  | { type: "step"; data: Step }
  | { type: "approval"; data: Approval }
  | { type: "question"; data: Question }
  | { type: "note"; data: Note };

export type UserMessage = {
  text: string;
  /** Who sent it, when that is not the user: a schedule or another session. */
  from?: string;
  /** False until the agent has it. An unsent message is sent again after a restart. */
  sent: boolean;
  /** The folder as it was just before, for "undo file changes". */
  snapshot?: string;
  /** What the page called it when it sent it. */
  key?: string;
};

/** Something the agent did: a command, a file change, a search, a tool, or a subagent. */
export type Step = {
  key: string; // the agent's own id for it
  kind: "command" | "edit" | "read" | "search" | "tool" | "subagent";
  title: string;
  status: "running" | "done" | "failed";
  input?: string;
  output?: string;
  /** Changes to files: the text before and after, or a patch as "git diff" makes it, whichever the agent sent. */
  diffs?: ({ path: string; before: string; after: string } | { patch: string })[];
};

/** What an agent does or wants to do, without how it went. */
export type Deed = Pick<Step, "kind" | "title" | "input" | "diffs">;

/** What an agent asks to be allowed. */
export type Ask = Deed & Pick<Approval, "reason">;

export type Approval = {
  title: string;
  detail: string;
  /** Why the agent asks, if it says so. */
  reason?: string;
  /** Not set for a tool of Cortex. */
  kind?: Step["kind"];
  diffs?: Step["diffs"];
  /** "gone" when the agent stopped before the user answered, "withdrawn" when it took it back. */
  answer: "waiting" | "allowed" | "refused" | "gone" | "withdrawn";
  /** While Cortex does it. Only still true if Cortex was stopped meanwhile. */
  doing?: boolean;
  /** Set when Cortex itself does it once allowed. Otherwise the agent is waiting to. */
  action?: {
    tool: string;
    input: unknown;
    /** Whose tool it is, when it is a connection's. The names of both can change before the answer. */
    rule?: { connection: string; tool: string };
  };
  /** Set when it is about a site in the user's own browser, and only a click there can allow it. */
  site?: { connection: string; host: string };
};

/** Something an agent wants to know. What it wants to be allowed is an approval. */
export type Form = { text: string; fields: Field[] };

export type Field = {
  key: string;
  label: string;
  about?: string;
  required: boolean;
  kind: "text" | "number" | "yes-no" | "one" | "many";
  /** A number without decimals. */
  whole?: boolean;
  /** Of "one" and "many". */
  choices?: { value: string; label: string; about?: string }[];
  /** What it is unless the user says otherwise. */
  usual?: Value;
};

export type Value = string | number | boolean | string[];
/** What the agent gets for an answer, by the key of the field. */
export type Values = Record<string, Value>;

export type Question = Form & {
  /** "gone" when the agent stopped waiting before the user answered. */
  answer: "waiting" | "answered" | "skipped" | "gone";
  /** What the user answered, in words. */
  given?: { label: string; text: string }[];
};

/** What an agent is told after the user stopped it in the middle of its work. */
export const goOn = "Go on.";

export type Note = {
  text: string;
  error?: boolean;
  /** Set when the user stopped it, so that it can be told to go on. */
  stopped?: boolean;
  /** Set when an account has to be signed in to in this box. */
  signIn?: string;
};
