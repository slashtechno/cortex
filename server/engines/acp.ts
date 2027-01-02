// Talks to an agent in a box through version 2 of the Agent Client Protocol: https://agentclientprotocol.com.
// Nothing here is about one agent: what is special about one is in its account, and comes from accounts/kinds.ts.
import { Readable, Writable } from "node:stream";
import type * as v1 from "@agentclientprotocol/sdk";
import {
  type CreateElicitationRequest,
  type CreateElicitationResponse,
  client,
  type InitializeResponse,
  type McpServer,
  methods,
  type NewSessionRequest,
  ndJsonStream,
  type PromptRequest,
  RequestError,
  type RequestPermissionRequest,
  type RequestPermissionResponse,
  type ResumeSessionRequest,
  type SessionConfigOption,
  type SessionUpdate,
} from "@agentclientprotocol/sdk/experimental/v2";
import type { LiveBox } from "../boxes/live.ts";
import { greet, greeted, type Line, talkV1, us } from "./acp-v1.ts";
import type { Command, Setup, SlashCommand } from "./engine.ts";
import { startAgent } from "./process.ts";

/** What Cortex asks of an agent, in whichever version it speaks. */
export type Talk = {
  canResume: boolean;
  canDelete: boolean;
  canUseTools: boolean;
  /** It has a place for Cortex's instructions. */
  takesInstructions: boolean;
  /** It can take a message while it works. */
  steers: boolean;
  open(request: NewSessionRequest): Promise<Opened>;
  resume(request: ResumeSessionRequest): Promise<Opened>;
  /** What it offers can change with that, and comes back. */
  choose(
    sessionId: string,
    configId: string,
    value: string,
  ): Promise<SessionConfigOption[] | null | undefined>;
  /** Gives it a message. That it is done is an update of its own: "idle". */
  prompt(request: PromptRequest): Promise<void>;
  /** For what is not in the protocol yet. */
  request(method: string, params: object): Promise<unknown>;
  delete(sessionId: string): Promise<unknown>;
  cancel(sessionId: string): Promise<void>;
  close(error?: Error): void;
};

type Opened = {
  sessionId: string;
  configOptions?: SessionConfigOption[] | null;
  availableCommands?: SlashCommand[] | null;
};

export type Listener = {
  /** The agent ended, or the line to its box did. */
  ended(error: Error): void;
  /** A subagent can have a session of its own, and tell about that one too. */
  update(update: SessionUpdate, sessionId: string): void;
  ask(request: RequestPermissionRequest): Promise<RequestPermissionResponse>;
  question(request: CreateElicitationRequest, signal: AbortSignal): Promise<CreateElicitationResponse>;
};

/** The last agent that was started, by box and account. */
const starts = new WeakMap<LiveBox, Map<string, Promise<unknown>>>();

/**
 * Starts an agent and talks to it. Those of one account start one after the other: the first can still be setting up
 * its folder, and two at once get in each other's way.
 */
export function startTalk(
  place: Pick<Setup, "box" | "sessionId" | "folder">,
  command: Command,
  listener: Listener,
): Promise<Talk> {
  const ofBox = starts.get(place.box) ?? new Map<string, Promise<unknown>>();
  starts.set(place.box, ofBox);
  const account = command.env.CORTEX_ACCOUNT ?? "";
  const before = ofBox.get(account) ?? Promise.resolve();
  const talk = before.catch(() => {}).then(() => start(place, command, listener));
  ofBox.set(account, talk);
  return talk;
}

async function start(
  place: Pick<Setup, "box" | "sessionId" | "folder">,
  command: Command,
  listener: Listener,
): Promise<Talk> {
  const channel = await startAgent(place.box, place.sessionId, place.folder, command);
  let said = "";
  channel.stderr.on("data", (bytes: Buffer) => {
    said = (said + bytes).slice(-2000);
  });
  const stream = ndJsonStream(Writable.toWeb(channel), Readable.toWeb(channel) as ReadableStream<Uint8Array>);
  let talk: Talk | undefined;
  const ended = new Promise<never>((_, reject) =>
    channel.on("close", () => {
      const error = new Error(said.trim() || "The agent stopped unexpectedly");
      talk?.close(error); // whoever waits for an answer learns why
      if (talk) listener.ended(error);
      reject(error);
    }),
  );
  ended.catch(() => {});
  const begin = async () => {
    const hello = await greet(stream);
    return hello.protocolVersion === 2
      ? talkV2(stream, listener, hello as InitializeResponse)
      : talkV1(stream, listener, hello as v1.InitializeResponse);
  };
  try {
    talk = await Promise.race([begin(), ended]);
    return talk;
  } catch (error) {
    channel.close();
    throw error;
  }
}

export const notSignedIn = -32000;

async function talkV2(stream: Line, listener: Listener, hello: InitializeResponse): Promise<Talk> {
  const connection = client({ name: "Cortex" })
    .onRequest(methods.client.session.requestPermission, ({ params }) => listener.ask(params))
    .onRequest(methods.client.elicitation.create, ({ params, signal }) => listener.question(params, signal))
    .onNotification(methods.client.session.update, ({ params }) =>
      listener.update(params.update, params.sessionId),
    )
    .connect(greeted(stream, hello));
  const { agent } = connection;
  const { capabilities, _meta } = await agent.request(methods.agent.initialize, {
    protocolVersion: 2,
    info: us,
  });
  const session = capabilities?.session;
  return {
    canResume: Boolean(session), // every agent with version 2 can
    canDelete: Boolean(session?.delete),
    canUseTools: Boolean(session?.mcp?.http),
    takesInstructions: Boolean(session?.systemPrompt),
    steers: (_meta?.steering as { supported?: boolean } | undefined)?.supported === true,
    open: (request) => agent.request(methods.agent.session.new, request),
    resume: async (request) => ({
      sessionId: request.sessionId,
      ...(await agent.request(methods.agent.session.resume, request)),
    }),
    async choose(sessionId, configId, value) {
      const choice = { sessionId, configId, type: "id" as const, value };
      return (await agent.request(methods.agent.session.setConfigOption, choice)).configOptions;
    },
    prompt: async (request) => void (await agent.request(methods.agent.session.prompt, request)),
    request: (method, params) => agent.request(method, params),
    delete: (sessionId) => agent.request(methods.agent.session.delete, { sessionId }),
    cancel: (sessionId) => agent.notify(methods.agent.session.cancel, { sessionId }).catch(() => {}), // it has ended
    close: (error) => connection.close(error),
  };
}

/** Cortex's own tools, for a session. */
export const cortexServer = ({ box, token }: Pick<Setup, "box" | "token">): McpServer[] => [
  {
    type: "http",
    name: "cortex",
    url: `http://127.0.0.1:${box.port}/mcp`,
    headers: [{ name: "Authorization", value: `Bearer ${token}` }],
  },
];

/** Some agents say only "Internal error", and what went wrong in the details. */
export function inWords(error: unknown): Error {
  const details = error instanceof RequestError && (error.data as { details?: unknown } | undefined)?.details;
  return typeof details === "string" ? new Error(details) : (error as Error);
}
