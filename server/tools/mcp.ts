// The tools as an MCP server, which is how every agent takes tools. One answer for each request: nothing is
// remembered between them, so a restart or a lost connection has nothing to break.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { Session } from "../sessions/store.ts";
import { useTool } from "./approvals.ts";
import { toolsFor } from "./list.ts";

export async function answerMcp(session: Session, request: Request): Promise<Response> {
  const server = new McpServer({ name: "cortex", version: "1" });
  for (const tool of await toolsFor(session)) {
    const { name, description, input, asks } = tool;
    server.registerTool(
      name,
      { description, inputSchema: input.shape, annotations: { readOnlyHint: !asks } },
      async (values: Record<string, unknown>) => {
        try {
          return { content: [{ type: "text", text: await useTool(session, tool, values) }] };
        } catch (error) {
          return { content: [{ type: "text", text: (error as Error).message }], isError: true };
        }
      },
    );
  }
  const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
  await server.connect(transport);
  return transport.handleRequest(request);
}
