// The tools as an MCP server, which is how every agent takes tools. One answer for each request: nothing is
// remembered between them, so a restart or a lost connection has nothing to break.
import { createMcpHandler, Server } from "@modelcontextprotocol/server";
import type { Session } from "../sessions/store.ts";
import { useTool } from "./approvals.ts";
import { toolsFor } from "./list.ts";

export function answerMcp(session: Session, request: Request): Promise<Response> {
  const handler = createMcpHandler(() => {
    const server = new Server({ name: "cortex", version: "1" }, { capabilities: { tools: {} } });
    server.setRequestHandler("tools/list", () => ({
      tools: toolsFor(session).map(({ name, description, schema, asks }) => ({
        name,
        description,
        inputSchema: schema as { type: "object" },
        annotations: { readOnlyHint: !asks },
      })),
    }));
    server.setRequestHandler("tools/call", async ({ params }) => {
      try {
        const text = await useTool(session, params.name, params.arguments ?? {});
        return { content: [{ type: "text", text }] };
      } catch (error) {
        return { content: [{ type: "text", text: (error as Error).message }], isError: true };
      }
    });
    return server;
  });
  return handler.fetch(request);
}
