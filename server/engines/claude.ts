// Runs Claude Code in a box, through Anthropic's Agent SDK.
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";
import {
  type Options,
  type Query,
  query,
  type SDKMessage,
  type SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import type { AskUserQuestionInput } from "@anthropic-ai/claude-agent-sdk/sdk-tools";
import { accountFolder } from "../accounts/kinds.ts";
import type { Account } from "../accounts/store.ts";
import type { LiveBox } from "../boxes/live.ts";
import { quote } from "../boxes/shell.ts";
import type { Deed, Form, Step, Values } from "../sessions/items.ts";
import {
  type Agent,
  ConnectionLost,
  ConversationGone,
  type Engine,
  interrupted,
  NotSignedIn,
  type Run,
  type Setup,
} from "./engine.ts";
import { claudeCommand, claudeEnv, claudePath } from "./install.ts";
import { startAgent, stopAgent } from "./process.ts";

/**
 * Named one by one, because some of the others look like they work and do not: a schedule made with Claude Code's
 * own CronCreate ends with the process.
 */
const builtIn =
  "Bash,Read,Edit,Write,NotebookEdit,WebFetch,WebSearch,Task,TaskStop,Skill,ToolSearch,AskUserQuestion";

export const claude: Engine = {
  start(run) {
    const messages = inbox(run.prompt ?? interrupted);
    const conversation = query({ prompt: messages.stream, options: optionsFor(run) });
    let working = true;
    let inBackground = 0;
    const steered = new Map<string, number>();

    conversation.supportedCommands().then(
      (commands) =>
        run.on({
          type: "report",
          report: { commands: commands.map(({ name, description }) => ({ name, description })) },
        }),
      () => {}, // it ended before that
    );
    reportEfforts(conversation, run).catch(() => {});
    const naming = run.prompt && !run.agentId ? nameConversation(conversation, run) : undefined;

    const done = (async () => {
      const read = readerOf(run.on);
      for await (const message of conversation) {
        for (const uuid of ("user_message_uuids" in message && message.user_message_uuids) || []) {
          const id = steered.get(uuid);
          if (id !== undefined) run.on({ type: "steered", id });
          steered.delete(uuid);
        }
        if (message.type === "assistant" && message.error === "authentication_failed")
          throw new NotSignedIn(plainText(message.message.content));
        if (message.type === "result" && message.subtype !== "success") {
          if (message.startup_failure_reason === "resume_target_not_found") throw new ConversationGone();
          throw new Error(message.errors.join("\n") || "Claude Code stopped early.");
        }
        read(message);
        if (message.type === "system" && message.subtype === "background_tasks_changed")
          inBackground = message.tasks.filter(({ ambient }) => !ambient).length;
        // A reply is not the end: Claude goes on by itself when something in the background is done. Until then it
        // must be able to hear from the user.
        if (message.type !== "system" || message.subtype !== "session_state_changed") continue;
        const idle = message.state === "idle";
        run.on({ type: "state", state: idle && inBackground > 0 ? "background" : "working" });
        if (idle && messages.waiting === 0 && inBackground === 0) {
          working = false;
          // A short reply can be done before its title. Closing ends both, so the title gets a moment more.
          const last = Promise.all([naming, reportContext(conversation, run)]);
          Promise.race([last, sleep(10_000)]).then(messages.close);
        }
      }
      if (run.box.closed && working) throw new ConnectionLost();
    })();

    return {
      done,
      stop: () => void conversation.interrupt().then(messages.close, messages.close),
      steer(id, text) {
        if (!working) return;
        const uuid = randomUUID();
        steered.set(uuid, id);
        messages.add(text, uuid);
      },
    } satisfies Agent;
  },
};

/** Claude Code's own names for the models of a plan. */
export async function askClaude(account: Account, box: LiveBox): Promise<string[]> {
  const { code, err } = await box.run(`${claudeCommand(account)} auth status`);
  if (code === 1) throw new Error("Not signed in in this box yet"); // as its documentation says
  if (code !== 0) throw new Error(err.trim() || "Claude Code does not start");
  const folder = accountFolder(account.id);
  const place = { box, folder, sessionId: randomUUID().slice(0, 8) };
  const nothing = new PassThrough({ objectMode: true });
  const conversation = query({
    prompt: nothing,
    options: {
      pathToClaudeCodeExecutable: "claude",
      spawnClaudeCodeProcess: ({ args }) => inBox(place, claudeEnv(account), args),
      settingSources: [],
    },
  });
  const tooLong = sleep(3 * 60_000, undefined, { ref: false }).then(() => {
    throw new Error("Claude Code did not answer in 3 minutes");
  });
  try {
    const models = await Promise.race([conversation.supportedModels(), tooLong]);
    return models.map(({ value }) => value).filter((name) => name !== "default"); // the same as one of the others
  } finally {
    conversation.close();
    stopAgent(box, place.sessionId).catch(() => {}); // it can hang
  }
}

/** Has Claude Code write a title. The SDK can do this but does not list it in its types, so it may go away. */
async function nameConversation(conversation: Query, run: Run) {
  const { generateSessionTitle } = conversation as {
    generateSessionTitle?(about: string): Promise<string | null>;
  };
  const title = await generateSessionTitle?.call(conversation, run.prompt!).catch(() => null);
  if (title) run.on({ type: "title", title });
}

async function reportEfforts(conversation: Query, run: Run) {
  const models = await conversation.supportedModels();
  const model = models.find(({ value, resolvedModel }) => value === run.model || resolvedModel === run.model);
  const efforts = (model?.supportedEffortLevels ?? []).map((value) => ({ value, name: value }));
  run.on({ type: "report", report: { efforts } });
}

async function reportContext(conversation: Query, run: Run) {
  const usage = await conversation.getContextUsage({ detail: "summary" }).catch(() => undefined); // it has ended
  if (usage)
    run.on({ type: "report", report: { context: { used: usage.totalTokens, size: usage.maxTokens } } });
}

/** Everything Claude Code is started with. */
function setupFor(setup: Setup) {
  const { account, box, effort, mode, model, token } = setup;
  const env: Record<string, string> = {
    ...claudeEnv(account),
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: "1", // or it never says that it is idle
  };
  if (account.kind === "anthropic") {
    env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${box.port}/models`;
    env.ANTHROPIC_AUTH_TOKEN = token;
    // Small jobs, such as titles, go to a Haiku model, which only Anthropic has.
    if (account.url && new URL(account.url).host !== "api.anthropic.com")
      env.ANTHROPIC_DEFAULT_HAIKU_MODEL = model;
  }
  const cortex = {
    type: "http",
    url: `http://127.0.0.1:${box.port}/mcp`,
    headers: { authorization: `Bearer ${token}` },
    timeout: 6 * 60_000, // or it gives up after one minute, and Cortex gives an MCP server five
  };
  const flags = {
    model,
    ...(effort && { effort }),
    "permission-mode": mode === "auto" ? "auto" : "default",
    settings: JSON.stringify({
      autoMemoryEnabled: false, // or it keeps notes about the user that they never see
      showThinkingSummaries: true, // or its thoughts come without text
      // Without this rule Claude Code runs commands it knows to be harmless without asking.
      ...(mode === "ask" && { permissions: { ask: ["Bash"] } }),
    }),
    "setting-sources": "user,project",
    tools: builtIn,
    "mcp-config": JSON.stringify({ mcpServers: { cortex } }),
    // Cortex asks about its own tools itself, the same way for every agent.
    allowedTools: "mcp__cortex",
    "append-system-prompt": setup.instructions,
  };
  return { env, flags };
}

/** Has Claude Code read the skills in ~/.agents/skills, as other agents do. It looks in the folder of its account. */
function shareSkills(box: LiveBox, env: Record<string, string>) {
  const folder = quote(env.CLAUDE_CONFIG_DIR!);
  return box.run(`mkdir -p ${folder}; test -e ${folder}/skills || ln -sfn ~/.agents/skills ${folder}/skills`);
}

function optionsFor(run: Run): Options {
  const { env, flags } = setupFor(run);
  return {
    extraArgs: flags,
    pathToClaudeCodeExecutable: "claude",
    spawnClaudeCodeProcess: ({ args }) => inBox(run, env, args),
    resume: run.agentId ?? undefined,
    resumeSessionAt: run.agentPoint ?? undefined,
    forkSession: run.agentPoint !== null,
    includePartialMessages: true,
    systemPrompt: { type: "preset", preset: "claude_code" },
    askWhenAutoModeCannotCheck: true, // the usual is to refuse, which leaves the user nothing to answer
    async canUseTool(name, input, { decisionReason: reason, signal }) {
      if (name === "AskUserQuestion") {
        const { questions } = input as unknown as AskUserQuestionInput;
        const values = await run.question(formFrom(questions), signal);
        if (!values) return { behavior: "deny", message: "The user skipped this question." };
        return { behavior: "allow", updatedInput: { questions, answers: answersFrom(questions, values) } };
      }
      return (await run.ask({ ...describe(name, input), reason }))
        ? { behavior: "allow", updatedInput: input }
        : { behavior: "deny", message: "The user said no." };
    },
  };
}

/** Claude Code names an answer after the whole question, and always lets the user write something else. */
const formFrom = (questions: AskUserQuestionInput["questions"]): Form => ({
  text: questions.length === 1 ? "Claude has a question." : "Claude has some questions.",
  fields: questions.flatMap(({ question, multiSelect, options }) => [
    {
      key: question,
      label: question,
      required: false,
      kind: multiSelect ? ("many" as const) : ("one" as const),
      choices: options.map(({ label, description }) => ({ value: label, label, about: description })),
    },
    {
      key: `${question} other`,
      label: `Another answer to: ${question}`,
      required: false,
      kind: "text" as const,
    },
  ]),
});

const answersFrom = (questions: AskUserQuestionInput["questions"], values: Values) =>
  Object.fromEntries(
    questions.map(({ question, multiSelect }) => {
      const chosen = values[question] ?? [];
      const own = values[`${question} other`];
      const all = own && !multiSelect ? [own] : [chosen, own ?? []]; // what is typed counts instead
      return [question, all.flat().join(", ") || "No answer"];
    }),
  );

/** The process the SDK talks to: "claude" in the box, over the box's connection. */
function inBox(run: Pick<Run, "box" | "sessionId" | "folder">, env: Record<string, string>, args: string[]) {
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
  const command = [claudePath, ...flags];
  shareSkills(run.box, env)
    .then(() => startAgent(run.box, run.sessionId, run.folder, { env, command }))
    .then(
      (channel) => {
        child.stdin.pipe(channel);
        channel.pipe(child.stdout);
        let problem = "";
        channel.stderr.on("data", (bytes: Buffer) => {
          problem = (problem + bytes).slice(-2000);
        });
        channel.on("close", (code?: number) => {
          if (code && problem) console.error(`Claude Code in session ${run.sessionId}: ${problem}`);
          child.exitCode = code ?? 1;
          child.emit("exit", child.exitCode, null);
        });
      },
      (error) => child.emit("error", error),
    );
  return child;
}

/** The messages for Claude. The SDK reads them one at a time and stops when this ends. */
function inbox(first: string) {
  const messages = new PassThrough({ objectMode: true });
  const add = (content: string, uuid = randomUUID()) =>
    messages.write({
      uuid,
      type: "user",
      message: { role: "user", content },
      parent_tool_use_id: null,
    } satisfies SDKUserMessage);
  add(first);
  return {
    stream: messages as AsyncIterable<SDKUserMessage>,
    add,
    close: () => void messages.end(),
    get waiting() {
      return messages.readableLength + messages.writableLength;
    },
  };
}

/** Turns what Claude Code reports into rows of the chat. */
function readerOf(on: Run["on"]) {
  const steps = new Map<string, Step>();
  let accepted = false;
  let messageId = "";
  let key = "";
  let text = "";

  return (message: SDKMessage) => {
    // What subagents do shows as the result of their own step.
    if ("parent_tool_use_id" in message && message.parent_tool_use_id) return;

    if (message.type === "system" && message.subtype === "init") {
      on({ type: "started", agentId: message.session_id });
    }

    // Only a reaction shows that Claude has the message. If it stops before, for want of a sign-in, it is sent again.
    const reacts = message.type === "stream_event" || message.type === "result";
    if (!accepted && reacts) {
      accepted = true;
      on({ type: "accepted" });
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
          on({ type: "text", key, text });
        }
        if (event.delta.type === "thinking_delta") {
          text += event.delta.thinking;
          on({ type: "thinking", key, text });
        }
      }
    }

    if (message.type === "assistant") {
      for (const block of message.message.content) {
        if (block.type === "text" && block.text)
          on({ type: "text", key: key || message.uuid, text: block.text, point: message.uuid });
        if (block.type === "tool_use" && block.name !== "AskUserQuestion") {
          const step: Step = {
            key: block.id,
            status: "running",
            ...describe(block.name, block.input as Record<string, unknown>),
          };
          steps.set(block.id, step);
          on({ type: "step", step });
        }
      }
    }

    if (message.type === "user" && Array.isArray(message.message.content)) {
      for (const block of message.message.content) {
        const step = block.type === "tool_result" && steps.get(block.tool_use_id);
        if (!step) continue;
        step.status = block.is_error ? "failed" : goesOn(message.tool_use_result) ? "running" : "done";
        step.output = plainText(block.content);
        on({ type: "step", step });
      }
    }

    if (message.type === "system" && message.subtype === "task_notification") {
      const step = steps.get(message.tool_use_id ?? "");
      // One that the agent waited for says the same just before its result.
      if (step?.status !== "running" || step.output === undefined) return;
      step.status = message.status === "failed" ? "failed" : "done";
      step.output += `\n\n${message.status === "stopped" ? "Stopped." : message.summary}`;
      on({ type: "step", step });
    }
  };
}

/** If a command or a subagent goes on in the background. Claude Code moves a command there when it takes long. */
function goesOn(result: unknown) {
  const { backgroundTaskId, status } = Object(result) as { backgroundTaskId?: string; status?: string };
  return Boolean(backgroundTaskId) || status === "async_launched";
}

function plainText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((part) => part.text ?? `(${part.type})`).join("\n");
}

/** Says in Cortex's own words what a tool of Claude Code is about to do. */
function describe(name: string, input: Record<string, unknown>): Deed {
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
