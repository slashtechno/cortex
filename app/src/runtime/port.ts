// runtime/port.ts: all the rest of Cortex knows about the agent runtime. Only runtime/<adapter>/ imports a runtime package.
import type { ChatView, ModelProfile, SessionStatus } from "@cortex/shared";
import type { Box } from "../box/port.ts";
import type { Policy } from "../policy/types.ts";
import type { Secrets } from "../secrets/types.ts";
import type { ToolSpec } from "./toolSpec.ts";

export type ConversationId = string;

export interface ModelRef {
  provider: string;
  model: string;
  reasoningEffort?: string | null;
}

export class ConversationBusy extends Error {
  constructor() {
    super("the chat is busy");
    this.name = "ConversationBusy";
  }
}

// Why a chat cannot be rewound to a message. `status` is the HTTP status the caller answers with.
export class RewindRefused extends Error {
  constructor(
    message: string,
    readonly status: 404 | 409
  ) {
    super(message);
    this.name = "RewindRefused";
  }
}

export interface SubmitInput {
  text: string;
  // Images sent to the model as part of the message.
  images?: { data: string; mimeType: string }[];
  // Idempotency key: a retry of the same submission returns the first.
  requestId: string;
  // steer: join the running turn. queue: run after it. reject: throw ConversationBusy.
  whenBusy: "steer" | "queue" | "reject";
}

export interface AgentRuntime {
  // Resumes unfinished work on boot.
  start(): Promise<void>;
  create(o: { sessionId: string; model: ModelRef }): Promise<ConversationId>;
  // Changes the model of a chat that is not running.
  configure(id: ConversationId, o: { model: ModelRef }): Promise<void>;
  submit(id: ConversationId, input: SubmitInput): Promise<void>;
  abort(id: ConversationId): Promise<void>;
  view(id: ConversationId): Promise<ChatView>;
  // Calls `on` with the current view, then again after each change. Returns the unsubscribe function.
  watch(id: ConversationId, on: (view: ChatView) => void): () => void;
  // Forgets the chat from the user message `itemId` onward, for edit and retry; only between runs. Returns the conversation to use afterwards. Throws RewindRefused.
  rewind(id: ConversationId, itemId: string): Promise<ConversationId>;
  // Removes every version of the artifact with this key from the chat. The model's own history is unchanged.
  hideArtifact(id: ConversationId, key: string): Promise<void>;
  // Renames the artifact with this key; its key and versions stay.
  renameArtifact(id: ConversationId, key: string, title: string): Promise<void>;
  decide(id: ConversationId, approvalId: string, answer: "approve" | "reject"): Promise<void>;
  // Estimated tokens every request carries besides the messages: the system prompt and the tool definitions.
  footprint(id: ConversationId): Promise<{ system: number; tools: number; toolCount: number }>;
  // A system note the model sees on its next turn.
  note(id: ConversationId, text: string): Promise<void>;
  // Writes a compaction summary now, keeping only the latest turn; only between runs. False when there was nothing to summarize.
  compact(id: ConversationId, instructions?: string): Promise<boolean>;
  // Removes the conversation and everything it owns from the run store. Does nothing if it is already gone; throws ConversationBusy while it has unfinished work.
  delete(id: ConversationId): Promise<void>;
  // Gives the run store's unused space back to the disk.
  reclaimSpace(): Promise<void>;
  close(): Promise<void>;
}

// What the host application provides to a runtime.
export interface RuntimeHost {
  // The chat's working folder in the box, looked up on every call so a project move needs no migration.
  cwd(sessionId: string): Promise<string>;
  // The limits for the chat's current model, looked up on every call so a profile change applies at once.
  profile(sessionId: string): Promise<ModelProfile>;
  // False for scheduled and heartbeat runs: nobody is there to answer an approval.
  attended(sessionId: string): boolean;
  setTitle(sessionId: string, title: string): void;
  notify(sessionId: string, kind: "blocked" | "failed", message: string): void;
  // Called when a chat's status changes, so the sessions index stays current.
  onStatus(sessionId: string, status: SessionStatus, error?: string): void;
}

export interface RuntimeDeps {
  box: Box;
  policy: Policy;
  secrets: Secrets;
  host: RuntimeHost;
  tools: () => Promise<ToolSpec[]>;
  systemPrompt(sessionId: string): Promise<string>;
}
