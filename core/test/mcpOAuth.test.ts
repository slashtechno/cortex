// OAuth for an MCP server: one that does not register apps asks for a client ID, and Authorize then goes through the browser with that client.
import { expect, test } from "bun:test";
import { mcp } from "../src/adapters/mcp/index.ts";
import { rig, signIn } from "./helpers.ts";

function authServer(o: { registration?: boolean } = {}) {
  const server: ReturnType<typeof Bun.serve> = Bun.serve({
    port: 0,
    fetch(req): Response {
      const base = `http://127.0.0.1:${server.port}`;
      const { pathname } = new URL(req.url);
      if (pathname.startsWith("/.well-known/oauth-protected-resource")) return Response.json({ resource: `${base}/mcp`, authorization_servers: [base], scopes_supported: ["repo"] });
      if (pathname.startsWith("/.well-known/oauth-authorization-server"))
        return Response.json({
          issuer: base,
          authorization_endpoint: `${base}/authorize`,
          token_endpoint: `${base}/token`,
          response_types_supported: ["code"],
          code_challenge_methods_supported: ["S256"],
          ...(o.registration ? { registration_endpoint: `${base}/register` } : {}),
        });
      return new Response("no", { status: 404 });
    },
  });
  return { server, url: `http://127.0.0.1:${server.port}/mcp` };
}

test("a server that does not register apps asks for a client ID; with one entered, Authorize opens its page with that client and Cortex's callback", async () => {
  const a = authServer();
  const r = rig([], { connections: mcp({ guard: async () => {} }) });
  const call = await signIn(r);
  try {
    const c = await r.connections.add({ name: "github", url: a.url, auth: "oauth" });
    const refused = await call("POST", `/connections/${c.id}/authorize`);
    expect([refused.status, await refused.json()]).toEqual([409, { error: expect.stringContaining("Client ID"), field: "clientId" }]);

    const edited = await (await call("PATCH", `/connections/${c.id}`, { auth: "oauth", clientId: " Iv1.abc ", clientSecret: "shh" })).json();
    expect(edited).toMatchObject({ clientId: "Iv1.abc", status: "needs_auth" });
    expect(JSON.stringify(edited)).not.toContain("shh");

    const started = await call("POST", `/connections/${c.id}/authorize`);
    const { url } = (await started.json()) as { url: string };
    const page = new URL(url);
    expect(page.pathname).toBe("/authorize");
    expect(page.searchParams.get("client_id")).toBe("Iv1.abc");
    expect(page.searchParams.get("redirect_uri")).toBe(`http://localhost/api/connections/${c.id}/oauth/callback`);
  } finally {
    r.close();
    await a.server.stop(true);
  }
});

test("a server that registers apps itself needs no client ID", async () => {
  const a = authServer({ registration: true });
  const r = rig([], { connections: mcp({ guard: async () => {} }) });
  const call = await signIn(r);
  try {
    const c = await r.connections.add({ name: "notes", url: a.url, auth: "oauth" });
    // Registration itself is not served here; the point is that no client ID is asked for.
    expect((await call("POST", `/connections/${c.id}/authorize`)).status).not.toBe(409);
  } finally {
    r.close();
    await a.server.stop(true);
  }
});
