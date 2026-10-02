// Local fake servers for OAuth and MCP tests.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";

// An OAuth authorization server with discovery, dynamic client registration and a token endpoint
// that accepts the authorization_code grant (needs code + verifier) and refresh_token "rt-1".
export function startFakeAuthServer() {
  const seen = { registeredClientId: undefined as string | undefined, tokenRequests: 0 };
  const server = Bun.serve({
    port: 0,
    fetch: async (req): Promise<Response> => {
      const url = new URL(req.url);
      const origin = `http://localhost:${server.port}`;
      if (url.pathname === "/.well-known/oauth-authorization-server") {
        return Response.json({
          issuer: origin,
          authorization_endpoint: `${origin}/authorize`,
          token_endpoint: `${origin}/token`,
          registration_endpoint: `${origin}/register`,
          response_types_supported: ["code"],
          grant_types_supported: ["authorization_code", "refresh_token"],
          code_challenge_methods_supported: ["S256"],
          token_endpoint_auth_methods_supported: ["none"],
        });
      }
      if (url.pathname === "/register" && req.method === "POST") {
        const body = (await req.json()) as Record<string, unknown>;
        seen.registeredClientId = "dcr-client-1";
        return Response.json({ ...body, client_id: seen.registeredClientId, client_id_issued_at: Math.floor(Date.now() / 1000) });
      }
      if (url.pathname === "/token" && req.method === "POST") {
        seen.tokenRequests++;
        const form = new URLSearchParams(await req.text());
        if (!form.get("client_id")) return new Response("invalid_client", { status: 400 });
        const grant = form.get("grant_type");
        const validCode = grant === "authorization_code" && form.get("code_verifier") && form.get("code");
        const validRefresh = grant === "refresh_token" && form.get("refresh_token") === "rt-1";
        if (!validCode && !validRefresh) return Response.json({ error: "invalid_grant" }, { status: 400 });
        return Response.json({
          access_token: `at-${seen.tokenRequests}`,
          refresh_token: "rt-1",
          token_type: "bearer",
          expires_in: 3600,
        });
      }
      return new Response("not found", { status: 404 });
    },
  });
  return { origin: `http://localhost:${server.port}`, seen, stop: () => server.stop(true) };
}

// A streamable-HTTP MCP server with one `ping` tool that answers 401 unless given `Bearer <token>`.
export async function startFakeMcpServer(token: string) {
  const mcp = new McpServer({ name: "fake-mcp", version: "1.0.0" });
  mcp.registerTool("ping", { description: "replies pong", inputSchema: {} }, async () => ({
    content: [{ type: "text", text: "pong" }],
  }));
  // Stateful: the client sends several requests over one transport, which stateless mode rejects.
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: () => crypto.randomUUID() });
  await mcp.connect(transport);
  const server = Bun.serve({
    port: 0,
    fetch: (req) =>
      req.headers.get("authorization") === `Bearer ${token}` ? transport.handleRequest(req) : new Response("unauthorized", { status: 401 }),
  });
  return { url: `http://localhost:${server.port}/`, stop: () => server.stop(true) };
}
