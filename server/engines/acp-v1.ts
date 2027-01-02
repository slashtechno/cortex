// Lets Cortex talk to agents that only have version 1 of the Agent Client Protocol, by putting what they say into the
// words of version 2. ROADMAP.md lists what can go with this file once the agents in accounts/kinds.ts have version 2.
import * as v1 from "@agentclientprotocol/sdk";
import type * as v2 from "@agentclientprotocol/sdk/experimental/v2";
import type { Listener, Talk } from "./acp.ts";
import { textIn } from "./reader.ts";

const { agent: methods } = v1.methods;

export const us = { name: "Cortex", version: "1" };

export type Line = ReturnType<typeof v1.ndJsonStream>;

/**
 * Asks for version 2, and hears which one the agent has. It can be asked only once, so this is said in the words of
 * both versions, and before one of them takes over the line.
 */
export async function greet({ readable, writable }: Line) {
  const [reader, writer] = [readable.getReader(), writable.getWriter()];
  try {
    const capabilities = { elicitation: { form: {} } }; // it can ask the user questions
    const session = { notices: {}, compaction: {} }; // or some put their own remarks into the reply
    const clientCapabilities = { ...capabilities, session };
    const params = { protocolVersion: 2, info: us, clientInfo: us, capabilities, clientCapabilities };
    await writer.write({ jsonrpc: "2.0", id: "hello", method: "initialize", params });
    while (true) {
      const { value, done } = await reader.read();
      if (done) throw new Error("The agent stopped unexpectedly");
      if (!("id" in value) || value.id !== "hello" || "method" in value) continue;
      if ("error" in value)
        throw new v1.RequestError(value.error.code, value.error.message, value.error.data);
      return value.result as { protocolVersion: number };
    }
  } finally {
    reader.releaseLock();
    writer.releaseLock();
  }
}

/** The library wants to greet by itself. It gets the answer that the agent gave already. */
export function greeted({ readable, writable }: Line, result: v2.InitializeResponse): Line {
  const writer = writable.getWriter();
  let incoming: ReadableStreamDefaultController<v1.AnyMessage>;
  return {
    readable: new ReadableStream({
      async start(controller) {
        incoming = controller;
        for await (const message of readable) controller.enqueue(message);
        controller.close();
      },
    }),
    writable: new WritableStream({
      write(message) {
        if (!("method" in message) || message.method !== "initialize") return writer.write(message);
        incoming.enqueue({ jsonrpc: "2.0", id: (message as { id: string }).id, result });
      },
    }),
  };
}

export function talkV1(
  stream: v1.Stream,
  listener: Listener,
  { agentCapabilities: can, _meta }: v1.InitializeResponse,
): Talk {
  const connection = v1
    .client({ name: "Cortex" })
    .onRequest(v1.methods.client.session.requestPermission, async ({ params }) => {
      const { toolCall, options, sessionId } = params;
      const subject = { type: "tool_call" as const, toolCall: inV2(toolCall) };
      const title = toolCall.title ?? "";
      const texts = toolCall.content?.map((part) => (part.type === "content" ? textIn(part.content) : ""));
      const description = texts?.filter(Boolean).join("\n");
      return (await listener.ask({
        sessionId,
        title,
        description,
        subject,
        options,
      })) as v1.RequestPermissionResponse;
    })
    .onRequest(
      v1.methods.client.elicitation.create,
      async ({ params, signal }) =>
        (await listener.question(
          params as v2.CreateElicitationRequest,
          signal,
        )) as v1.CreateElicitationResponse,
    )
    .onNotification(v1.methods.client.session.update, ({ params }) => {
      const update = updateInV2(params.update);
      if (update) listener.update(update, params.sessionId);
    })
    .connect(stream);
  const { agent } = connection;

  const session = can?.sessionCapabilities;
  return {
    canResume: Boolean(session?.resume),
    canDelete: Boolean(session?.delete),
    canUseTools: Boolean(can?.mcpCapabilities?.http),
    takesInstructions: Boolean(session?.systemPrompt),
    steers: (_meta?.steering as { supported?: boolean } | undefined)?.supported === true,
    open: async (request) =>
      optionsInV2(await agent.request(methods.session.new, request as v1.NewSessionRequest)),
    resume: async (request) =>
      optionsInV2({
        sessionId: request.sessionId,
        ...(await agent.request(methods.session.resume, request as v1.ResumeSessionRequest)),
      }),
    async choose(sessionId, configId, value) {
      const now = await agent.request(methods.session.setConfigOption, { sessionId, configId, value });
      return inV2Options(now.configOptions);
    },
    /** Version 1 answers when the work is done. Nothing is said about what still runs, which means "unknown". */
    async prompt(request) {
      const tell = (state: object) =>
        listener.update({ sessionUpdate: "state_update", ...state } as v2.SessionUpdate, request.sessionId);
      tell({ state: "running" });
      const { stopReason } = await agent.request(methods.session.prompt, request as v1.PromptRequest);
      tell({ state: "idle", stopReason });
    },
    request: (method, params) => agent.request(method, params),
    delete: (sessionId) => agent.request(methods.session.delete, { sessionId }),
    cancel: (sessionId) => agent.notify(methods.session.cancel, { sessionId }).catch(() => {}), // it has ended
    close: (error) => connection.close(error),
  };
}

const optionsInV2 = ({ sessionId, configOptions }: v1.NewSessionResponse) => ({
  sessionId,
  configOptions: inV2Options(configOptions),
});

const inV2Options = (options: v1.SessionConfigOption[] | null | undefined) =>
  options?.map(({ id, ...option }) => ({ ...option, configId: id })) as v2.SessionConfigOption[] | undefined;

/** Left out is what Cortex does not show. */
function updateInV2(update: v1.SessionUpdate): v2.SessionUpdate | undefined {
  switch (update.sessionUpdate) {
    case "tool_call":
    case "tool_call_update":
      return { ...inV2(update), sessionUpdate: "tool_call_update" };
    case "user_message_chunk":
    case "agent_message_chunk":
    case "agent_thought_chunk":
      return { ...update, messageId: update.messageId ?? "" } as v2.SessionUpdate;
    case "config_option_update":
      return { ...update, configOptions: inV2Options(update.configOptions) } as v2.SessionUpdate;
    case "session_info_update":
    case "usage_update":
    case "available_commands_update":
    case "compaction_update":
    case "notice":
      return update as v2.SessionUpdate;
  }
}

/** Version 1 sends a changed file as its whole text before and after, and version 2 a patch. Both are understood. */
const inV2 = (call: v1.ToolCallUpdate) => call as unknown as v2.ToolCallUpdate;
