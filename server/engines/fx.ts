// Runs fx in a box, through the Agent Client Protocol: https://fx.sh/docs/using-fx/acp
import { Readable, Writable } from "node:stream";
import {
  client,
  type McpServerHttp,
  methods,
  ndJsonStream,
  RequestError,
  type SessionUpdate,
} from "@agentclientprotocol/sdk";
import { accountFolder } from "../accounts/kinds.ts";
import type { LiveBox } from "../boxes/live.ts";
import { quote } from "../boxes/shell.ts";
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
import { programs } from "./install.ts";
import { startAgent } from "./process.ts";

const notSignedIn = -32000;
const invalid = -32602;

export const fx: Engine = {
  inTerminal,
  history,
  start(run) {
    let stopped = false;
    let stop = () => {
      stopped = true;
    };
    let steer = (_id: number, _text: string) => {};
    const steering: number[] = []; // in the order fx takes them

    const done = (async () => {
      const read = reader(run.on);
      const connection = await connect(run, run.ask, (update) => {
        if (update.sessionUpdate === "user_message_chunk" && steering.length > 0)
          run.on({ type: "steered", id: steering.shift()! });
        read(update);
      });
      const { agent } = connection;
      try {
        await hello(agent);
        const sessionId = await openConversation(run, agent);
        run.on({ type: "started", agentId: sessionId });
        if (stopped) return;
        stop = () => void agent.notify(methods.agent.session.cancel, { sessionId });
        steer = (id, text) => {
          steering.push(id);
          const prompt = [{ type: "text" as const, text }];
          // It answers after the whole turn, when nobody listens any more.
          agent
            .request(methods.agent.session.prompt, { sessionId, prompt, _meta: { fx: { steer: true } } })
            .catch(() => {});
        };
        const turn = agent.request(methods.agent.session.prompt, {
          sessionId,
          prompt: run.prompt === null ? [] : [{ type: "text", text: run.prompt }],
          ...(run.prompt === null && { _meta: { fx: { continueRecovery: true } } }),
        });
        await turn;
        run.on({ type: "accepted" });
      } catch (error) {
        if (run.box.closed) throw new ConnectionLost();
        // The line broke after fx had finished, so there is nothing left to carry on with.
        if (run.prompt === null && error instanceof RequestError && error.code === invalid) return;
        if (error instanceof RequestError && error.code === notSignedIn) run.on({ type: "signIn" });
        else throw error;
      } finally {
        connection.close();
      }
    })();

    return { done, stop: () => stop(), steer: (id, text) => steer(id, text) } satisfies Agent;
  },
};

/** Everything fx is started with, over its protocol and in a terminal alike. */
async function setupFor(setup: Setup) {
  const { account, box, mode, model, token } = setup;
  const home = accountFolder(account.id);
  await box.run(`mkdir -p ${quote(home)}`);
  await writeJson(box, `${home}/settings.json`, {
    auto_upgrade: false,
    permission: { "mcp_cortex_*": "allow" }, // Cortex asks about its own tools itself
    providers: {
      // Cortex passes these requests on to the account's own address with the key added.
      cortex: {
        protocol: "openai-chat-completions",
        base_url: `http://127.0.0.1:${box.port}/models`,
        auth: { type: "bearer", env: "CORTEX_TOKEN" },
        title_model: model,
      },
    },
  });
  const provider = account.kind === "chatgpt" ? "codex" : "cortex";
  return {
    env: { FX_HOME: home, CORTEX_TOKEN: token },
    flags: [mode === "auto" ? "--auto" : "--ask", "--provider", provider, "--model", model],
  };
}

/** Cortex's tools. */
const toolsFor = ({ box, token }: Setup): [McpServerHttp & { type: "http" }] => [
  {
    type: "http",
    name: "cortex",
    url: `http://127.0.0.1:${box.port}/mcp`,
    headers: [{ name: "Authorization", value: `Bearer ${token}` }],
  },
];

const writeJson = (box: LiveBox, path: string, value: object) =>
  box.run(`cat > ${quote(path)}`, JSON.stringify(value, null, 2));

async function inTerminal(setup: Setup): Promise<Command> {
  const { env, flags } = await setupFor(setup);
  const [{ name, type, url }] = toolsFor(setup); // over the protocol they are sent
  const server = { type, url, bearer_token_env: "CORTEX_TOKEN" };
  await writeJson(setup.box, `${accountFolder(setup.account.id)}/mcp.json`, {
    mcpServers: { [name]: server },
  });
  return { env, command: [programs.fx.path, "--resume", setup.agentId!, ...flags] };
}

async function history(setup: Setup): Promise<Turn[]> {
  const turns: Turn[] = [];
  let messageId: string | null | undefined;
  const read = reader((event) => isForChat(event) && turns.at(-1)?.events.push(event));
  const connection = await connect(
    setup,
    async () => false,
    (update) => {
      if (update.sessionUpdate !== "user_message_chunk") return read(update);
      // Its message ids are new in every replay, so a message is known by its place.
      if (update.messageId !== messageId) turns.push({ id: String(turns.length + 1), text: "", events: [] });
      messageId = update.messageId;
      if (update.content.type === "text") turns.at(-1)!.text += update.content.text;
    },
  );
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

const hello = (agent: Client) =>
  agent.request(methods.agent.initialize, {
    protocolVersion: 1,
    clientCapabilities: { session: { notices: {} } }, // or fx mixes its own remarks into the reply
  });

async function connect(setup: Setup, ask: Run["ask"], read: (update: SessionUpdate) => void) {
  const { env, flags } = await setupFor(setup);
  const channel = await startAgent(setup.box, setup.sessionId, setup.folder, {
    env,
    command: [programs.fx.path, "acp", ...flags],
  });
  let problem = "";
  channel.stderr.on("data", (bytes: Buffer) => {
    problem = (problem + bytes).slice(-2000);
  });
  const stream = ndJsonStream(Writable.toWeb(channel), Readable.toWeb(channel) as ReadableStream<Uint8Array>);
  const connection = client({ name: "Cortex" })
    .onRequest(methods.client.session.requestPermission, async ({ params }) => {
      const allowed = await ask(describe(params.toolCall as ToolCall));
      const option = params.options.find(({ kind }) => kind === (allowed ? "allow_once" : "reject_once"));
      return {
        outcome: option ? { outcome: "selected", optionId: option.optionId } : { outcome: "cancelled" },
      };
    })
    .onNotification(methods.client.session.update, ({ params }) => read(params.update))
    .connect(stream);
  channel.on("close", () => connection.close(new Error(problem.trim() || "fx stopped unexpectedly")));
  return connection;
}

type Client = Awaited<ReturnType<typeof connect>>["agent"];

async function openConversation(run: Run, agent: Client): Promise<string> {
  const options = { cwd: run.folder, mcpServers: toolsFor(run) };
  if (run.agentId) {
    await agent.request(methods.agent.session.resume, { sessionId: run.agentId, ...options });
    return run.agentId;
  }
  const { sessionId } = await agent.request(methods.agent.session.new, {
    ...options,
    _meta: { fx: { systemPrompt: [{ type: "text", text: run.instructions }] } },
  });
  return sessionId;
}

type ToolCall = {
  toolCallId: string;
  name?: string;
  title?: string;
  kind?: string;
  rawInput?: Record<string, unknown>;
};

/** Turns what fx reports into rows of the chat. */
function reader(on: Run["on"]) {
  const steps = new Map<string, Step>();
  const texts = new Map<string, string>();
  let accepted = false;
  let block = 0; // fx names a whole reply, which can have steps between its paragraphs

  function add(type: "text" | "thinking", id: string, more: string) {
    const key = `${type}:${id}:${block}`;
    const text = (texts.get(key) ?? "") + more;
    texts.set(key, text);
    on({ type, key, text });
  }

  return (update: SessionUpdate) => {
    // Only a reaction shows that fx has the message. If the line breaks before, it is sent again.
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
        const step: Step = { key: update.toolCallId, status: "running", ...describe(update as ToolCall) };
        steps.set(step.key, step);
        on({ type: "step", step });
        break;
      }
      case "tool_call_update": {
        const step = steps.get(update.toolCallId);
        if (!step) break;
        const output = update.content
          ?.map((part) => (part.type === "content" && part.content.type === "text" ? part.content.text : ""))
          .join("\n");
        if (output) step.output = unwrapped(output, step.kind);
        if (update.status === "completed") step.status = "done";
        if (update.status === "failed") step.status = "failed";
        on({ type: "step", step });
        break;
      }
    }
  };
}

/** fx puts what a subagent or a tool said inside JSON of its own. The user wants only what it said. */
function unwrapped(output: string, kind: Step["kind"]): string {
  if (kind !== "subagent" && kind !== "tool") return output;
  try {
    const reply = JSON.parse(output.slice(output.indexOf("{")));
    const said = reply.result?.content?.map(({ text = "" }) => text).join("\n");
    return said ?? reply.output ?? reply.result ?? output;
  } catch {
    return output;
  }
}

/** Says in Cortex's own words what a tool of fx is about to do. */
function describe(call: ToolCall): Deed {
  const input = call.rawInput ?? {};
  const text = (key: string) => String(input[key] ?? "");
  const path = text("path");
  switch (call.name) {
    case "shell":
      return { kind: "command", title: text("command") || text("action"), input: text("command") };
    case "write_file":
      return { kind: "edit", title: path, diffs: [{ path, before: "", after: text("content") }] };
    case "edit_file":
      return {
        kind: "edit",
        title: path,
        diffs: [{ path, before: text("old_string"), after: text("new_string") }],
      };
    case "read_file":
      return { kind: "read", title: path };
    case "web_fetch":
      return { kind: "read", title: text("url") };
    case "subagent":
      return { kind: "subagent", title: call.title ?? text("agent"), input: text("message") };
    default:
      return {
        kind: call.kind === "search" ? "search" : "tool",
        title:
          call.kind === "search" ? text("pattern") || text("query") || (call.title ?? "") : readable(call),
        input: JSON.stringify(input, null, 2),
      };
  }
}

const readable = (call: ToolCall) =>
  (call.name ?? call.title ?? "tool").replace(/^mcp_cortex_/, "").replaceAll("_", " ");
