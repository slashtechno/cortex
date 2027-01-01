// Talks to an agent in a box through the Agent Client Protocol: https://agentclientprotocol.com. Several agents
// speak it, and each says in a file of its own only what is different about it.
import { Readable, Writable } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";
import {
  client,
  type McpServerHttp,
  methods,
  ndJsonStream,
  type PromptResponse,
  RequestError,
  type SessionConfigOption,
  type SessionUpdate,
  type ToolCallContent,
  type ToolCallUpdate,
} from "@agentclientprotocol/sdk";
import type { Deed, Step } from "../sessions/items.ts";
import {
  type Agent,
  type Command,
  ConnectionLost,
  ConversationGone,
  type Engine,
  interrupted,
  isForChat,
  NotSignedIn,
  type Run,
  type Setup,
  type Turn,
} from "./engine.ts";
import { startAgent } from "./process.ts";

export type AcpProgram = {
  /** Starts it with the protocol on its standard input and output. */
  command(setup: Setup): Promise<Command>;
  inTerminal?: Engine["inTerminal"];
  /** What it gets with a new conversation, besides what the protocol has a place for. */
  newConversation?(run: Run): Record<string, unknown>;
  /** Runs before each prompt, with what the agent lets its user choose. */
  opened?(agent: Client, sessionId: string, options: SessionConfigOption[], run: Run): Promise<void>;
  /** Adds a message while it works. True once the agent has it. An agent may say so by repeating it. */
  steer(agent: Client, sessionId: string, text: string, repeated: Promise<void>): Promise<boolean>;
  /** Says in Cortex's own words what one of its tools is about to do, where the protocol tells too little. */
  describe?(call: Call): Deed | undefined;
  /** The part of a tool's output that is for the user. */
  output?(text: string, kind: Step["kind"]): string;
  /** Whether that is only the start of it. */
  isCut?(text: string, kind: Step["kind"]): boolean;
};

export type Prompt = { prompt: { type: "text"; text: string }[]; _meta?: Record<string, unknown> };
export type Client = Connection["agent"];

/** A tool call, with what an agent told about it so far. */
export type Call = {
  name: string;
  title: string;
  kind: string;
  path: string;
  /** One of the tool's inputs as text, or "". */
  input(name: string): string;
  inputs: Record<string, unknown>;
};

export const notSignedIn = -32000;

export const textPrompt = (text: string): Prompt => ({ prompt: [{ type: "text", text }] });

/** Cortex's tools. */
export const toolsFor = ({ box, token }: Setup): [McpServerHttp & { type: "http" }] => [
  {
    type: "http",
    name: "cortex",
    url: `http://127.0.0.1:${box.port}/mcp`,
    headers: [{ name: "Authorization", value: `Bearer ${token}` }],
  },
];

export function overAcp(program: AcpProgram): Engine {
  return {
    // What is said in a terminal comes back to the chat, so an agent has both or neither.
    ...(program.inTerminal && {
      inTerminal: program.inTerminal,
      history: (setup: Setup) => history(program, setup),
    }),
    start(run) {
      let stopped = false;
      let stop = () => {
        stopped = true;
      };
      let steer = (_id: number, _text: string) => {};
      const repeats: (() => void)[] = []; // one for each message added, in the order the agent takes them

      const done = (async () => {
        const { read, deedOf } = reader(program, run.on);
        let connection: Connection | undefined;
        try {
          const ask: Ask = (toolCall, onlyAlways) => {
            const deed = deedOf(toolCall);
            if (onlyAlways)
              deed.input =
                `${deed.input ?? ""}\n\nOnce you allow this, the agent does not ask about it again.`.trim();
            return run.ask(deed);
          };
          const named = Promise.withResolvers<void>();
          connection = await connect(run, await program.command(run), ask, (update) => {
            if (update.sessionUpdate === "session_info_update" && update.title) named.resolve();
            if (update.sessionUpdate === "user_message_chunk") repeats.shift()?.();
            read(update);
          });
          const { agent } = connection;
          await hello(agent);
          const sessionId = await openConversation(program, run, agent);
          run.on({ type: "started", agentId: sessionId });
          if (stopped) return;
          stop = () => void agent.notify(methods.agent.session.cancel, { sessionId });
          steer = (id, text) => {
            const repeated = new Promise<void>((resolve) => repeats.push(resolve));
            program.steer(agent, sessionId, text, repeated).then(
              (arrived) => arrived && run.on({ type: "steered", id }),
              () => {}, // it was too late, so the message is sent next
            );
          };
          const { stopReason } = (await agent.request(methods.agent.session.prompt, {
            sessionId,
            ...textPrompt(run.prompt ?? interrupted),
          })) as PromptResponse;
          steer = () => {}; // too late from here on
          run.on({ type: "accepted" });
          const early = stoppedEarly[stopReason];
          if (early) run.on({ type: "note", text: early, error: true });
          // Some agents name a new conversation a moment after their first reply.
          if (!run.agentId && stopReason === "end_turn") await Promise.race([named.promise, sleep(3000)]);
        } catch (error) {
          if (run.box.closed) throw new ConnectionLost();
          const problem = inWords(error);
          if (error instanceof RequestError && error.code === notSignedIn)
            throw new NotSignedIn(problem.message);
          throw problem;
        } finally {
          connection?.close();
        }
      })();

      return { done, stop: () => stop(), steer: (id, text) => steer(id, text) } satisfies Agent;
    },
  };
}

const stoppedEarly: Partial<Record<PromptResponse["stopReason"], string>> = {
  max_tokens: "The agent stopped: its reply reached the model's length limit.",
  max_turn_requests: "The agent stopped: it reached its own limit of steps.",
  refusal: "The model declined to go on.",
};

/** Some agents say only "Internal error", and what went wrong in the details. */
export function inWords(error: unknown): Error {
  const details = error instanceof RequestError && (error.data as { details?: unknown } | undefined)?.details;
  return typeof details === "string" ? new Error(details) : (error as Error);
}

async function history(program: AcpProgram, setup: Setup): Promise<Turn[]> {
  const turns: Turn[] = [];
  let messageId: string | null | undefined;
  const { read } = reader(program, (event) => isForChat(event) && turns.at(-1)?.events.push(event));
  const nobody = async () => false;
  const connection = await connect(setup, await program.command(setup), nobody, (update) => {
    if (update.sessionUpdate !== "user_message_chunk") return read(update);
    // Some agents give a message a new id in every replay, so it is known by its place.
    if (update.messageId !== messageId) turns.push({ id: String(turns.length + 1), text: "", events: [] });
    messageId = update.messageId;
    if (update.content.type === "text") turns.at(-1)!.text += update.content.text;
  });
  try {
    await hello(connection.agent);
    await connection.agent.request(methods.agent.session.load, {
      sessionId: setup.agentId!,
      cwd: setup.folder,
      mcpServers: [],
    });
  } finally {
    connection.close();
  }
  return turns;
}

export const hello = (agent: Client) =>
  agent.request(methods.agent.initialize, {
    protocolVersion: 1,
    clientCapabilities: { session: { notices: {} } }, // or fx mixes its own remarks into the reply
  });

type Connection = Awaited<ReturnType<typeof connect>>;

/** Answers an agent that wants to be allowed something. onlyAlways when it cannot be allowed just once. */
type Ask = (toolCall: ToolCallUpdate, onlyAlways: boolean) => Promise<boolean>;

/** Starts an agent and talks to it. */
export async function connect(
  place: Pick<Setup, "box" | "sessionId" | "folder">,
  command: Command,
  ask: Ask,
  read: (update: SessionUpdate) => void,
) {
  const channel = await startAgent(place.box, place.sessionId, place.folder, command);
  let problem = "";
  channel.stderr.on("data", (bytes: Buffer) => {
    problem = (problem + bytes).slice(-2000);
  });
  const stream = ndJsonStream(Writable.toWeb(channel), Readable.toWeb(channel) as ReadableStream<Uint8Array>);
  const connection = client({ name: "Cortex" })
    .onRequest(methods.client.session.requestPermission, async ({ params }) => {
      const { toolCall, options } = params;
      const offered = (answer: "allow" | "reject") =>
        options.find(({ kind }) => kind === `${answer}_once`) ??
        options.find(({ kind }) => kind === `${answer}_always`);
      const allowed = await ask(toolCall, offered("allow")?.kind === "allow_always");
      const option = offered(allowed ? "allow" : "reject");
      return {
        outcome: option ? { outcome: "selected", optionId: option.optionId } : { outcome: "cancelled" },
      };
    })
    .onNotification(methods.client.session.update, ({ params }) => read(params.update))
    .connect(stream);
  channel.on("close", () => connection.close(new Error(problem.trim() || "The agent stopped unexpectedly")));
  return connection;
}

async function openConversation(program: AcpProgram, run: Run, agent: Client): Promise<string> {
  const options = { cwd: run.folder, mcpServers: toolsFor(run) };
  if (run.agentId) {
    const { configOptions } = await agent
      .request(methods.agent.session.resume, { sessionId: run.agentId, ...options })
      .catch((error) => {
        if (error instanceof RequestError && error.code !== notSignedIn) throw new ConversationGone();
        throw error;
      });
    await program.opened?.(agent, run.agentId, configOptions ?? [], run);
    return run.agentId;
  }
  const { sessionId, configOptions } = await agent.request(methods.agent.session.new, {
    ...options,
    ...program.newConversation?.(run),
  });
  await program.opened?.(agent, sessionId, configOptions ?? [], run);
  return sessionId;
}

/** Turns what an agent reports into rows of the chat. */
function reader(program: AcpProgram, on: Run["on"]) {
  const steps = new Map<string, { call: RawCall; step: Step }>();
  const texts = new Map<string, string>();
  let accepted = false;
  let block = 0; // an agent can name a whole reply, which can have steps between its paragraphs

  function add(type: "text" | "thinking", id: string, more: string) {
    const key = `${type}:${id}:${block}`;
    const text = (texts.get(key) ?? "") + more;
    texts.set(key, text);
    on({ type, key, text });
  }

  /** What an update says about how the call went. */
  function put({ content, status }: Pick<ToolCallUpdate, "content" | "status">, step: Step) {
    const diffs = diffsIn(content);
    if (diffs) step.diffs = diffs;
    const output = content
      ?.map((part) => (part.type === "content" && part.content.type === "text" ? part.content.text : ""))
      .join("\n");
    if (output) {
      step.output = program.output?.(output, step.kind) ?? output;
      step.cut = program.isCut?.(output, step.kind);
    }
    if (status === "completed") step.status = "done";
    if (status === "failed") step.status = "failed";
    on({ type: "step", step });
  }

  /** An agent can ask about a call by its id alone, after it told about the call itself. */
  function deedOf(toolCall: ToolCallUpdate): Deed {
    const known = steps.get(toolCall.toolCallId);
    const call = { ...known?.call, ...given(toolCall) } as RawCall;
    const diffs = diffsIn(toolCall.content) ?? known?.step.diffs;
    return { ...inWordsOf(program, call), ...(diffs && { diffs }) };
  }

  const read = (update: SessionUpdate) => {
    // Only a reaction shows that the agent has the message. If the line breaks before, it is sent again.
    if (!accepted && /^(agent_|tool_call$)/.test(update.sessionUpdate)) {
      accepted = true;
      on({ type: "accepted" });
    }
    switch (update.sessionUpdate) {
      case "agent_message_chunk":
        if (update.content.type === "text") add("text", update.messageId ?? "", update.content.text);
        break;
      case "agent_thought_chunk":
        if (update.content.type === "text") add("thinking", update.messageId ?? "", update.content.text);
        break;
      case "session_info_update":
        if (update.title) on({ type: "title", title: update.title });
        break;
      case "tool_call": {
        block++;
        const call = update as RawCall;
        const step: Step = {
          key: update.toolCallId,
          status: "running",
          ...inWordsOf(program, call),
        };
        steps.set(step.key, { call, step });
        put(update, step);
        break;
      }
      case "tool_call_update": {
        const known = steps.get(update.toolCallId);
        if (!known) break; // what a subagent does shows as the result of its own step
        const { call, step } = known;
        // Some agents tell of a call before they know all of its input.
        if (update.rawInput) Object.assign(step, inWordsOf(program, Object.assign(call, given(update))));
        put(update, step);
        break;
      }
    }
  };
  return { read, deedOf };
}

/** An update without what it leaves out, which would hide what is known already. */
const given = (update: object) =>
  Object.fromEntries(Object.entries(update).filter(([, value]) => value != null));

type RawCall = {
  name?: string | null;
  title?: string | null;
  kind?: string | null;
  rawInput?: unknown;
  locations?: { path: string }[] | null;
};

function callFrom({ name, title, kind, rawInput, locations }: RawCall): Call {
  const inputs = (rawInput ?? {}) as Record<string, unknown>;
  const input = (name: string) => String(inputs[name] ?? "");
  const path = input("path") || (locations?.[0]?.path ?? "");
  return { name: name ?? "", title: title ?? "", kind: kind ?? "", path, input, inputs };
}

function diffsIn(content: ToolCallContent[] | null | undefined): Step["diffs"] {
  const diffs = content?.filter((part) => part.type === "diff");
  if (diffs?.length)
    return diffs.map(({ path, oldText, newText }) => ({ path, before: oldText ?? "", after: newText }));
}

const inWordsOf = (program: AcpProgram, raw: RawCall) => {
  const call = callFrom(raw);
  return program.describe?.(call) ?? describe(call);
};

/** The protocol has a few kinds of tools, whatever an agent calls its own. */
function describe(call: Call): Deed {
  const { input, path, title } = call;
  switch (call.kind) {
    case "execute":
      return { kind: "command", title: input("command") || title, input: input("command") };
    case "edit":
    case "delete":
    case "move":
      return { kind: "edit", title: path || title };
    case "read":
    case "fetch":
      return { kind: "read", title: path || input("url") || input("pattern") || title };
    default:
      return describeOther(call);
  }
}

/** A tool of no such kind, such as one of Cortex's own. */
function describeOther({ name, title, kind, input, inputs }: Call): Deed {
  const search = kind === "search";
  return {
    kind: search ? "search" : "tool",
    title: search
      ? input("pattern") || input("query") || title
      : (name || title || "tool").replace(/^(mcp_)?cortex_/, "").replaceAll("_", " "),
    input: JSON.stringify(inputs, null, 2),
  };
}
