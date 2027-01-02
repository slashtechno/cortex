// Turns what an agent reports in the Agent Client Protocol into rows of the chat.
import type {
  ContentBlock,
  RequestPermissionRequest,
  SessionUpdate,
  ToolCallContent,
  ToolCallUpdate,
} from "@agentclientprotocol/sdk/experimental/v2";
import type { Deed, Step } from "../sessions/items.ts";
import type { Run } from "./engine.ts";

/** Everything told about a tool call so far. Each update only has what is new. */
type Call = Partial<ToolCallUpdate>;

export function reader(on: Run["on"]) {
  const calls = new Map<string, Call>();
  const outputs = new Map<string, Buffer>(); // of commands, by terminal
  const texts = new Map<string, string>();
  let block = 0; // an agent can name a whole reply, which can have steps between its paragraphs

  function write(type: "text" | "thinking", id: string, text: (before: string) => string) {
    const key = `${type}:${id}:${block}`;
    texts.set(key, text(texts.get(key) ?? ""));
    on({ type, key, text: texts.get(key)! });
  }

  function tell(id: string) {
    const call = calls.get(id)!;
    const output = outputOf(call, outputs);
    const step: Step = { ...deedFrom(call), key: id, status: statusOf(call), ...(output && { output }) };
    on({ type: "step", step });
  }

  function addOutput(terminal: string, bytes: Buffer, before = outputs.get(terminal)) {
    outputs.set(terminal, before ? Buffer.concat([before, bytes]) : bytes);
    for (const [id, { content }] of calls)
      if (content?.some((part) => part.type === "terminal" && part.terminalId === terminal)) tell(id);
  }

  function read(update: SessionUpdate) {
    switch (update.sessionUpdate) {
      case "agent_message_chunk":
        return write(
          "text",
          update.messageId as string,
          (text) => text + textIn(update.content as ContentBlock),
        );
      case "agent_thought_chunk":
        return write(
          "thinking",
          update.messageId as string,
          (text) => text + textIn(update.content as ContentBlock),
        );
      case "agent_message":
      case "agent_thought": {
        const { messageId, content } = update as { messageId: string; content?: ContentBlock[] | null };
        const type = update.sessionUpdate === "agent_message" ? "text" : "thinking";
        if (content) write(type, messageId, () => content.map(textIn).join(""));
        return;
      }
      case "tool_call_update": {
        const call = update as ToolCallUpdate;
        if (!calls.has(call.toolCallId)) block++;
        calls.set(call.toolCallId, { ...calls.get(call.toolCallId), ...given(call) });
        return tell(call.toolCallId);
      }
      case "tool_call_content_chunk": {
        const { toolCallId, content } = update as { toolCallId: string; content: ToolCallContent };
        const call = calls.get(toolCallId);
        if (!call) return;
        call.content = [...(call.content ?? []), content];
        return tell(toolCallId);
      }
      case "terminal_output_chunk": {
        const { terminalId, data } = update as { terminalId: string; data: string };
        return addOutput(terminalId, Buffer.from(data, "base64"));
      }
      case "terminal_update": {
        const { terminalId, output } = update as { terminalId: string; output?: { data: string } | null };
        if (output) addOutput(terminalId, Buffer.from(output.data, "base64"), Buffer.alloc(0)); // all of it
        return;
      }
      case "compaction_update":
        if (update.status === "completed")
          on({ type: "note", text: "The agent shortened the conversation to make room." });
        return;
      case "notice":
        if (update.severity === "error")
          on({ type: "note", text: [update.title, update.description].filter(Boolean).join("\n") });
        return;
      case "session_info_update":
        if (update.title) on({ type: "title", title: update.title as string });
    }
  }

  /** What the agent asks to be allowed. It can name a call by its id alone, after telling about the call itself. */
  function deedOf({ title, subject }: RequestPermissionRequest): Deed {
    if (subject?.type === "command") {
      const command = String(subject.command);
      return { kind: "command", title: command, input: command };
    }
    if (subject?.type !== "tool_call") return { kind: "tool", title };
    const call = subject.toolCall as ToolCallUpdate;
    return deedFrom({ title, ...calls.get(call.toolCallId), ...given(call) });
  }

  /** What comes now belongs to another reply, also if the agent gives it the name of an earlier one. */
  const nextReply = () => {
    block++;
  };

  return { read, deedOf, nextReply };
}

/** An update without what it leaves out, which would hide what is known already. */
const given = (update: ToolCallUpdate) =>
  Object.fromEntries(Object.entries(update).filter(([, value]) => value != null)) as ToolCallUpdate;

export const textIn = (content: ContentBlock) => (content.type === "text" ? String(content.text) : "");

function statusOf({ status }: Call): Step["status"] {
  if (status === "completed") return "done";
  return status === "failed" || status === "cancelled" ? "failed" : "running";
}

const outputOf = ({ content }: Call, outputs: Map<string, Buffer>) =>
  (content ?? [])
    .map((part) => {
      if (part.type === "content") return textIn(part.content as ContentBlock);
      return part.type === "terminal" ? (outputs.get(String(part.terminalId))?.toString() ?? "") : "";
    })
    .filter(Boolean)
    .join("\n");

/** Changes to files. Version 1 of the protocol sends the whole text before and after, and version 2 a patch. */
function diffsIn(content: ToolCallContent[] = []): Step["diffs"] {
  const diffs = content.flatMap((part) => {
    if (part.type !== "diff") return [];
    const { path, oldText, newText, patch } = part as {
      path?: string;
      oldText?: string | null;
      newText?: string;
      patch?: { text: string } | null;
    };
    if (patch) return { patch: patch.text };
    return path ? { path, before: oldText ?? "", after: newText ?? "" } : [];
  });
  return diffs.length > 0 ? diffs : undefined;
}

/** What a call does, in Cortex's own words. The protocol has a few kinds of tools, whatever an agent calls its own. */
function deedFrom(call: Call): Deed {
  const inputs = (call.rawInput ?? {}) as Record<string, unknown>;
  const input = (name: string) => (typeof inputs[name] === "string" ? (inputs[name] as string) : "");
  const title = call.title || call.name || "tool";
  const path = input("path") || call.locations?.[0]?.path || "";
  const diffs = diffsIn(call.content ?? undefined);
  // Some call a tool of a server "execute". What has a command is one, whatever else it says.
  const tool = "command" in inputs || diffs ? "" : toolOfServer(title, input);
  if (tool) return { kind: "tool", title: tool, input: JSON.stringify(inputs.arguments ?? inputs, null, 2) };
  switch (call.kind) {
    case "execute": {
      const command = title || input("command");
      return { kind: "command", title: command, input: input("command") || command };
    }
    case "edit":
    case "delete":
    case "move":
      return { kind: "edit", title: path || title, ...(diffs && { diffs }) };
    case "read":
    case "fetch":
      return { kind: "read", title: path || input("url") || input("pattern") || title };
    case "search":
      return { kind: "search", title: input("pattern") || input("query") || title };
    default:
      return { kind: "tool", title, input: JSON.stringify(inputs, null, 2) };
  }
}

/** The tool of an MCP server, which agents name differently: cortex_list_schedules, mcp__cortex__list_schedules, or with
 * the server and the tool in its input, which some write with capitals. */
function toolOfServer(title: string, input: (name: string) => string) {
  const own = /^(?:mcp[_.]*)?cortex[_./: ]+(\w+)$/.exec(title)?.[1];
  if (own) return own.replaceAll("_", " ");
  const [server, tool] = [input("server") || input("ServerName"), input("tool") || input("ToolName")];
  return server && tool && `${server === "cortex" ? "" : `${server}: `}${tool.replaceAll("_", " ")}`;
}
