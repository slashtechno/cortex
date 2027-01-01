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
  type Engine,
  isForChat,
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
  /** The prompt that carries on with what was cut off. */
  carryOn: Prompt;
  /** Adds a message while it works. True once the agent has it. An agent may say so by repeating it. */
  steer(agent: Client, sessionId: string, text: string, repeated: Promise<void>): Promise<boolean>;
  /** Says in Cortex's own words what one of its tools is about to do. */
  describe(call: Call): Deed;
  /** The part of a tool's output that is for the user. */
  output?(text: string, kind: Step["kind"]): string;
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
const invalid = -32602;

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
        const read = reader(program, run.on);
        let connection: Connection | undefined;
        try {
          const ask = (toolCall: ToolCallUpdate) => {
            const diffs = diffsIn(toolCall.content);
            return run.ask({ ...program.describe(callFrom(toolCall)), ...(diffs && { diffs }) });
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
          const prompt = run.prompt === null ? program.carryOn : textPrompt(run.prompt);
          const { stopReason } = (await agent.request(methods.agent.session.prompt, {
            sessionId,
            ...prompt,
          })) as PromptResponse;
          run.on({ type: "accepted" });
          // Some agents name a new conversation a moment after their first reply.
          if (!run.agentId && stopReason === "end_turn") await Promise.race([named.promise, sleep(3000)]);
        } catch (error) {
          if (run.box.closed) throw new ConnectionLost();
          // The line broke after the agent had finished, so there is nothing left to carry on with.
          if (run.prompt === null && error instanceof RequestError && error.code === invalid) return;
          if (error instanceof RequestError && error.code === notSignedIn) run.on({ type: "signIn" });
          else throw error;
        } finally {
          connection?.close();
        }
      })();

      return { done, stop: () => stop(), steer: (id, text) => steer(id, text) } satisfies Agent;
    },
  };
}

async function history(program: AcpProgram, setup: Setup): Promise<Turn[]> {
  const turns: Turn[] = [];
  let messageId: string | null | undefined;
  const read = reader(program, (event) => isForChat(event) && turns.at(-1)?.events.push(event));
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

/** Starts an agent and talks to it. ask answers when it wants to be allowed something. */
export async function connect(
  place: Pick<Setup, "box" | "sessionId" | "folder">,
  command: Command,
  ask: (toolCall: ToolCallUpdate) => Promise<boolean>,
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
      const allowed = await ask(toolCall);
      const option = options.find(({ kind }) => kind === (allowed ? "allow_once" : "reject_once"));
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
    const { configOptions } = await agent.request(methods.agent.session.resume, {
      sessionId: run.agentId,
      ...options,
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

  return (update: SessionUpdate) => {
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
          ...program.describe(callFrom(call)),
        };
        steps.set(step.key, { call, step });
        on({ type: "step", step });
        break;
      }
      case "tool_call_update": {
        const known = steps.get(update.toolCallId);
        if (!known) break; // what a subagent does shows as the result of its own step
        const { call, step } = known;
        // Some agents tell of a call before they know all of its input.
        if (update.rawInput) Object.assign(step, program.describe(callFrom(Object.assign(call, update))));
        const diffs = diffsIn(update.content);
        if (diffs) step.diffs = diffs;
        const output = update.content
          ?.map((part) => (part.type === "content" && part.content.type === "text" ? part.content.text : ""))
          .join("\n");
        if (output) step.output = program.output?.(output, step.kind) ?? output;
        if (update.status === "completed") step.status = "done";
        if (update.status === "failed") step.status = "failed";
        on({ type: "step", step });
        break;
      }
    }
  };
}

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

/** How a tool is described that an agent's file has no words for, such as one of Cortex's own. */
export function describeOther({ name, title, kind, input, inputs }: Call): Deed {
  const search = kind === "search";
  return {
    kind: search ? "search" : "tool",
    title: search
      ? input("pattern") || input("query") || title
      : (name || title || "tool").replace(/^(mcp_)?cortex_/, "").replaceAll("_", " "),
    input: JSON.stringify(inputs, null, 2),
  };
}
