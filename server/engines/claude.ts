// Runs Claude Code in a box, through Anthropic's Agent SDK.
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";
import { type Options, query, type SDKMessage, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { accountFolder } from "../accounts/kinds.ts";
import type { Step } from "../sessions/items.ts";
import { type Agent, ConnectionLost, type Engine, type Run } from "./engine.ts";
import { programs } from "./install.ts";
import { startAgent } from "./process.ts";

/**
 * Named one by one, because some of the others look like they work and do not: a schedule made with Claude Code's
 * own CronCreate ends with the process, and AskUserQuestion waits for its own terminal.
 */
const builtIn = [
  ...["Bash", "Read", "Edit", "Write", "NotebookEdit", "WebFetch", "WebSearch"],
  ...["Task", "TaskStop", "Skill", "ToolSearch"],
];

const carryOn = "The connection was lost and is back. Check what was already done, then carry on.";

export const claude: Engine = {
  start(run) {
    const messages = inbox(run.prompt ?? carryOn);
    const conversation = query({ prompt: messages.stream, options: optionsFor(run) });
    let working = true;

    const naming = run.prompt && !run.agentId ? nameConversation(conversation, run) : undefined;

    const done = (async () => {
      const read = reader(run);
      try {
        for await (const message of conversation) {
          read(message);
          if (message.type === "result" && messages.waiting === 0) {
            working = false;
            // A short reply can be done before its title. Closing ends both, so the title gets a moment more.
            Promise.race([naming, sleep(10_000)]).then(messages.close);
          }
        }
      } catch (error) {
        if (run.box.closed) throw new ConnectionLost();
        throw error;
      }
      if (run.box.closed && working) throw new ConnectionLost();
    })();

    return {
      done,
      stop: () => void conversation.interrupt().then(messages.close, messages.close),
      async steer(text) {
        if (working) messages.add(text);
        return working;
      },
    } satisfies Agent;
  },
};

/** Has Claude Code write a title. The SDK can do this but does not list it in its types, so it may go away. */
async function nameConversation(conversation: ReturnType<typeof query>, run: Run) {
  const { generateSessionTitle } = conversation as {
    generateSessionTitle?(about: string): Promise<string | null>;
  };
  const title = await generateSessionTitle?.call(conversation, run.prompt!).catch(() => null);
  if (title) run.on({ type: "title", title });
}

function optionsFor(run: Run): Options {
  const env: Record<string, string> = {
    CLAUDE_CONFIG_DIR: accountFolder(run.account.id),
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
  };
  if (run.account.kind === "anthropic") {
    env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${run.box.port}/models`;
    env.ANTHROPIC_AUTH_TOKEN = run.token;
    // Small jobs, such as titles, go to a Haiku model, which only Anthropic has.
    if (run.account.url && new URL(run.account.url).host !== "api.anthropic.com")
      env.ANTHROPIC_DEFAULT_HAIKU_MODEL = run.model;
  }
  return {
    model: run.model,
    pathToClaudeCodeExecutable: "claude",
    spawnClaudeCodeProcess: ({ args }) => inBox(run, env, args),
    resume: run.agentId ?? undefined,
    resumeSessionAt: run.agentPoint ?? undefined,
    forkSession: run.agentPoint !== null,
    includePartialMessages: true,
    systemPrompt: { type: "preset", preset: "claude_code", append: run.instructions },
    settingSources: ["user", "project"],
    permissionMode: run.mode === "auto" ? "auto" : "default",
    // Without this rule Claude Code runs commands it knows to be harmless without asking.
    settings: run.mode === "strict" ? { permissions: { ask: ["Bash"] } } : {},
    settingsDelivery: "initialize",
    // Cortex asks about its own tools itself, the same way for every agent.
    allowedTools: ["mcp__cortex"],
    tools: builtIn,
    mcpServers: {
      cortex: {
        type: "http",
        url: `http://127.0.0.1:${run.box.port}/mcp`,
        headers: { authorization: `Bearer ${run.token}` },
      },
    },
    askWhenAutoModeCannotCheck: true, // the usual is to refuse, which leaves the user nothing to answer
    async canUseTool(name, input) {
      const { title, input: detail, diffs } = describe(name, input);
      const allowed = await run.ask(title, detail ?? diffs?.map((diff) => diff.after).join("\n") ?? "");
      return allowed
        ? { behavior: "allow", updatedInput: input }
        : { behavior: "deny", message: "The user said no." };
    },
  };
}

/** The process the SDK talks to: "claude" in the box, over the box's connection. */
function inBox(run: Run, env: Record<string, string>, args: string[]) {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    killed: false,
    exitCode: null as number | null,
    kill() {
      child.killed = true;
      child.stdin.end();
      return true;
    },
  });
  const flags = args.slice(args.findIndex((arg) => arg.startsWith("--")));
  startAgent(run.box, run.sessionId, run.folder, env, [programs.claude.path, ...flags]).then(
    (channel) => {
      child.stdin.pipe(channel);
      channel.pipe(child.stdout);
      channel.stderr.resume();
      channel.on("close", (code?: number) => {
        child.exitCode = code ?? 1;
        child.emit("exit", child.exitCode, null);
      });
    },
    (error) => child.emit("error", error),
  );
  return child;
}

/** The messages for Claude. The SDK reads them one at a time and stops when this closes. */
function inbox(first: string) {
  const queue = [first];
  let closed = false;
  let wake = () => {};
  async function* stream(): AsyncGenerator<SDKUserMessage> {
    while (true) {
      while (queue.length > 0)
        yield {
          type: "user",
          message: { role: "user", content: queue.shift()! },
          parent_tool_use_id: null,
        };
      if (closed) return;
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
    }
  }
  return {
    stream: stream(),
    get waiting() {
      return queue.length;
    },
    add(text: string) {
      queue.push(text);
      wake();
    },
    close() {
      closed = true;
      wake();
    },
  };
}

/** Turns what Claude Code reports into rows of the chat. */
function reader(run: Run) {
  const steps = new Map<string, Step>();
  let messageId = "";
  let key = "";
  let text = "";

  return (message: SDKMessage) => {
    // What subagents do shows as the result of their own step.
    if ("parent_tool_use_id" in message && message.parent_tool_use_id) return;

    if (message.type === "system" && message.subtype === "init") {
      run.on({ type: "started", agentId: message.session_id });
      run.on({ type: "accepted" });
    }

    if (message.type === "stream_event") {
      const { event } = message;
      if (event.type === "message_start") messageId = event.message.id;
      if (event.type === "content_block_start") {
        key = `${messageId}:${event.index}`;
        text = "";
      }
      if (event.type === "content_block_delta") {
        if (event.delta.type === "text_delta") {
          text += event.delta.text;
          run.on({ type: "text", key, text });
        }
        if (event.delta.type === "thinking_delta") {
          text += event.delta.thinking;
          run.on({ type: "thinking", key, text });
        }
      }
    }

    if (message.type === "assistant") {
      if (message.error === "authentication_failed") {
        run.on({ type: "signIn" });
        return;
      }
      for (const block of message.message.content) {
        if (block.type === "text" && block.text)
          run.on({ type: "text", key: key || message.uuid, text: block.text, point: message.uuid });
        if (block.type === "tool_use") {
          const step: Step = {
            key: block.id,
            status: "running",
            ...describe(block.name, block.input as Record<string, unknown>),
          };
          steps.set(block.id, step);
          run.on({ type: "step", step });
        }
      }
    }

    if (message.type === "user" && Array.isArray(message.message.content)) {
      for (const block of message.message.content) {
        const step = block.type === "tool_result" && steps.get(block.tool_use_id);
        if (!step) continue;
        step.status = block.is_error ? "failed" : "done";
        step.output = plainText(block.content);
        run.on({ type: "step", step });
      }
    }

    if (message.type === "result" && message.subtype !== "success")
      run.on({ type: "note", text: message.errors.join("\n") || "Claude Code stopped early.", error: true });
  };
}

function plainText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((part) => part.text ?? `(${part.type})`).join("\n");
}

/** Says in Cortex's own words what a tool of Claude Code is about to do. */
function describe(
  name: string,
  input: Record<string, unknown>,
): Pick<Step, "kind" | "title" | "input" | "diffs"> {
  const text = (key: string) => String(input[key] ?? "");
  const path = text("file_path");
  switch (name) {
    case "Bash":
      return { kind: "command", title: text("command"), input: text("command") };
    case "Edit":
      return {
        kind: "edit",
        title: path,
        diffs: [{ path, before: text("old_string"), after: text("new_string") }],
      };
    case "Write":
      return { kind: "edit", title: path, diffs: [{ path, before: "", after: text("content") }] };
    case "Read":
      return { kind: "read", title: path };
    case "Grep":
    case "Glob":
      return { kind: "search", title: text("pattern") };
    case "WebSearch":
      return { kind: "search", title: text("query") };
    case "WebFetch":
      return { kind: "read", title: text("url") };
    case "Task":
    case "Agent":
      return { kind: "subagent", title: text("description"), input: text("prompt") };
    default:
      return {
        kind: "tool",
        title: name.replace(/^mcp__cortex__/, "").replaceAll("_", " "),
        input: JSON.stringify(input, null, 2),
      };
  }
}
