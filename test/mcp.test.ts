import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { getRequestListener } from "@hono/node-server";
import { Hono } from "hono";
import { addUser } from "../server/auth/users.ts";
import { finishSignIn, loadTools, NeedsSignIn, startSignIn } from "../server/connections/mcp.ts";
import { addConnection, getConnection, saveConnection } from "../server/connections/store.ts";
import { connectionTools } from "../server/connections/tools.ts";

const user = addUser("robin").id;
const redirect = "http://localhost/api/connections/signed-in";

/** A server like Notion's: it signs people in, and cancels each renewal once it was used. */
async function startService({ registers = true } = {}) {
  let signIns = 0;
  const renewals = new Set<string>();
  const service = new Hono();
  const server = createServer(getRequestListener(service.fetch));
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const origin = `http://localhost:${(server.address() as AddressInfo).port}`;
  const issue = () => {
    const token = String(++signIns);
    renewals.add(token);
    return { access_token: token, refresh_token: token, token_type: "Bearer", expires_in: 3600 };
  };
  service.get("/where-to-sign-in", (c) =>
    c.json({ resource: `${origin}/mcp`, authorization_servers: [`${origin}/accounts`] }),
  );
  service.get("/.well-known/oauth-authorization-server/accounts", (c) =>
    c.json({
      issuer: `${origin}/accounts`,
      authorization_endpoint: `${origin}/authorize`,
      token_endpoint: `${origin}/token`,
      ...(registers && { registration_endpoint: `${origin}/register` }),
      authorization_response_iss_parameter_supported: true,
      response_types_supported: ["code"],
      code_challenge_methods_supported: ["S256"],
    }),
  );
  service.post("/register", async (c) =>
    c.json({ ...((await c.req.json()) as object), client_id: "cortex" }, 201),
  );
  service.post("/token", async (c) => {
    await new Promise((resolve) => setTimeout(resolve, 50));
    const { grant_type, code, refresh_token } = (await c.req.parseBody()) as Record<string, string>;
    const right = grant_type === "refresh_token" ? renewals.delete(refresh_token!) : code === "agreed";
    return right ? c.json(issue()) : c.json({ error: "invalid_grant" }, 400);
  });
  service.post("/mcp", async (c) => {
    if (signIns === 0 || c.req.header("authorization") !== `Bearer ${signIns}`) {
      c.header("www-authenticate", `Bearer resource_metadata="${origin}/where-to-sign-in"`);
      return c.body(null, 401);
    }
    const { id, method, params } = (await c.req.json()) as {
      id?: number;
      method: string;
      params?: { name: string };
    };
    const inputSchema = { type: "object" };
    const results: Record<string, object> = {
      initialize: {
        protocolVersion: "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "x", version: "1" },
      },
      "tools/list": {
        tools: [
          { name: "find", inputSchema, annotations: { readOnlyHint: true } },
          { name: "write", inputSchema },
        ],
      },
      "tools/call": { content: [{ type: "text", text: `did ${params?.name}` }] },
    };
    if (id === undefined) return c.body(null, 202);
    const error = { code: -32601, message: "Method not found" }; // it does not know the newest MCP
    return c.json({ jsonrpc: "2.0", id, ...(results[method] ? { result: results[method] } : { error }) });
  });
  return { origin, issuer: `${origin}/accounts`, signIns: () => signIns, stop: () => server.close() };
}

test("a sign-in on a server's own page lasts, and many agents at once renew it only once", async () => {
  const service = await startService();
  const id = addConnection(user, {
    name: "Notes",
    kind: "mcp",
    data: { url: `${service.origin}/mcp`, secret: "", oauth: {}, tools: [] },
  });
  const connection = () => {
    const found = getConnection(user, id);
    assert.ok(found.kind === "mcp");
    return found;
  };
  await assert.rejects(loadTools(connection()), NeedsSignIn);
  const page = new URL((await startSignIn(user, id, redirect))!);
  await assert.rejects(finishSignIn(user, "made-up", "agreed", service.issuer), /not started here/);
  const state = page.searchParams.get("state")!;
  await assert.rejects(finishSignIn(user, state, "agreed", "https://other.example.com"), /issuer/i);
  await finishSignIn(user, state, "agreed", service.issuer);

  const [find, write] = connectionTools(user, "box");
  assert.equal(find!.name, "notes_find");
  assert.ok(!find!.asks && write!.asks);

  const signedIn = connection();
  signedIn.data.oauth.ends = Date.now() - 1;
  delete signedIn.data.oauth.tokens!.issuer; // as an older Cortex saved it
  saveConnection(signedIn);
  const run = () => find!.run({} as never, {} as never);
  const late = new Promise((resolve) => setTimeout(resolve, 20)).then(run);
  assert.deepEqual(await Promise.all([run(), run(), late]), ["did find", "did find", "did find"]);
  assert.equal(service.signIns(), 2);
  service.stop();
});

test("a server where Cortex cannot register itself takes the client ID of the user's own app", async () => {
  const service = await startService({ registers: false });
  const add = (name: string, client?: { client_id: string }) =>
    addConnection(user, {
      name,
      kind: "mcp",
      data: { url: `${service.origin}/mcp`, secret: "", client, oauth: {}, tools: [] },
    });
  await assert.rejects(startSignIn(user, add("Without"), redirect), /client ID/);
  const page = new URL((await startSignIn(user, add("With", { client_id: "mine" }), redirect))!);
  assert.equal(page.searchParams.get("client_id"), "mine");
  await finishSignIn(user, page.searchParams.get("state")!, "agreed", service.issuer);
  service.stop();
});
