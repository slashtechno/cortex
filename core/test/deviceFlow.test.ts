// OAuth for a server that does not register apps itself: an entered client, then a device sign-in against a local authorization server.
import { expect, test } from "bun:test";
import { mcp } from "../src/adapters/mcp/index.ts";
import { pollDevice, startDevice } from "../src/adapters/mcp/device.ts";
import { NeedsAuth, type Connections, type OAuthStore } from "../src/ports/connections.ts";
import { cleanup, rig, signIn, tempDir } from "./helpers.ts";

type Answer = { status?: number; body: Record<string, unknown> };

function authServer(o: { device?: Record<string, unknown>; registration?: boolean; headerOnly?: boolean } = {}) {
  const tokens: Answer[] = [];
  const asked: { path: string; form: Record<string, string> }[] = [];
  const server: ReturnType<typeof Bun.serve> = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req): Promise<Response> {
      const base = `http://127.0.0.1:${server.port}`;
      const { pathname } = new URL(req.url);
      if (o.headerOnly && pathname === "/mcp") {
        if (req.method !== "POST") return new Response("no", { status: 405 });
        if (req.headers.get("authorization") !== "Bearer fresh")
          return new Response("no", { status: 401, headers: { "www-authenticate": `Bearer resource_metadata="${base}/sign-in", scope="profile"` } });
        const m = (await req.json()) as { id?: number; method: string };
        if (m.id === undefined) return new Response(null, { status: 202 });
        return Response.json({
          jsonrpc: "2.0",
          id: m.id,
          result: m.method === "initialize" ? { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "x", version: "1" } } : { tools: [] },
        });
      }
      if (pathname === (o.headerOnly ? "/sign-in" : "/.well-known/oauth-protected-resource/mcp"))
        return Response.json({ resource: `${base}/mcp`, authorization_servers: [base], scopes_supported: ["repo", "read:user"] });
      if (pathname.startsWith("/.well-known/oauth-authorization-server"))
        return Response.json({
          issuer: base,
          authorization_endpoint: `${base}/authorize`,
          token_endpoint: `${base}/token`,
          device_authorization_endpoint: `${base}/device`,
          client_id_metadata_document_supported: true,
          response_types_supported: ["code"],
          code_challenge_methods_supported: ["S256"],
          grant_types_supported: ["authorization_code", "refresh_token", "urn:ietf:params:oauth:grant-type:device_code"],
          ...(o.registration ? { registration_endpoint: `${base}/register` } : {}),
        });
      if (req.method !== "POST" || pathname === "/mcp") return new Response("no", { status: 404 });
      const form = Object.fromEntries(new URLSearchParams(await req.text()));
      asked.push({ path: pathname, form });
      if (pathname === "/device")
        return Response.json({ device_code: "dev-1", user_code: "WDJB-MJHT", verification_uri: "https://auth.example.test/activate", expires_in: 900, interval: 5, ...o.device });
      if (pathname === "/token") {
        const a = tokens.shift() ?? { body: { error: "authorization_pending" } };
        return Response.json(a.body, { status: a.status ?? 200 });
      }
      return new Response("no", { status: 404 });
    },
  });
  return { server, url: `http://127.0.0.1:${server.port}/mcp`, tokens, asked };
}

/** The real adapter's sign-in, with the tool listing answered here: it reports the token it would send. */
function port(): { port: Connections; listedWith: unknown[] } {
  const real = mcp({ pick: async () => ["127.0.0.1"] });
  const listedWith: unknown[] = [];
  return {
    listedWith,
    port: {
      ...real,
      listTools: async (t) => {
        const tokens = (t.oauth as OAuthStore).load().tokens;
        if (!tokens) throw new NeedsAuth("no tokens");
        listedWith.push(tokens.access_token);
        return [{ name: "whoami", description: "Who is signed in", schema: { type: "object" }, readOnly: true, destructive: false, openWorld: false }];
      },
    },
  };
}

/** `hang`: the wait between asks never ends, as when the process stops mid sign-in. */
async function setUp(o: { dir?: string; hang?: boolean } = {}) {
  const p = port();
  let clock = Date.now();
  const sleeps: number[] = [];
  const r = rig([], {
    connections: p.port,
    now: () => clock,
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
      await (o.hang ? new Promise<void>(() => {}) : Bun.sleep(1));
    },
    ...(o.dir ? { dir: o.dir } : {}),
  });
  const call = await signIn(r);
  const done = async (id: string) => {
    while (r.connections.get(id).device) await Bun.sleep(2);
    return r.connections.get(id);
  };
  return { r, call, sleeps, done, listedWith: p.listedWith };
}

test("a server that does not register apps asks for a client ID, then signs in by device code, slowing down when told to", async () => {
  const a = authServer();
  const { r, call, sleeps, done, listedWith } = await setUp();
  await using _ = r;
  try {
    const c = await r.connections.add({ name: "github", url: a.url });
    const refused = await call("POST", `/connections/${c.id}/authorize`);
    expect(await refused.json()).toEqual({ url: null });
    expect(r.connections.get(c.id)).toMatchObject({ status: "needs_auth", error: expect.stringContaining("client ID") });

    const edited = await (await call("PATCH", `/connections/${c.id}`, { clientId: " Iv1.abc ", clientSecret: "shh" })).json();
    expect(edited).toMatchObject({ clientId: "Iv1.abc", status: "needs_auth", device: null });
    expect(JSON.stringify(edited)).not.toContain("shh");

    a.tokens.push(
      { body: { error: "authorization_pending" } },
      { status: 400, body: { error: "slow_down" } },
      { body: { access_token: "gho_1", refresh_token: "ghr_1", token_type: "bearer", expires_in: 28800 } },
    );
    await call("POST", `/connections/${c.id}/authorize`);
    expect(r.connections.get(c.id).device).toMatchObject({ userCode: "WDJB-MJHT", verificationUri: expect.stringContaining("/activate"), waiting: true });
    expect(a.asked[0]).toEqual({ path: "/device", form: { client_id: "Iv1.abc", scope: "repo read:user", resource: a.url } });

    const ready = await done(c.id);
    expect(ready).toMatchObject({ status: "ready", device: null, clientId: "Iv1.abc", error: null });
    expect(ready.tools.map((t) => t.name)).toEqual(["whoami"]);
    expect(listedWith).toEqual(["gho_1"]);
    // 5 s as the server set, then 5 s more after slow_down.
    expect(sleeps).toEqual([5000, 5000, 10000]);
    expect(a.asked.at(-1)).toEqual({
      path: "/token",
      form: { grant_type: "urn:ietf:params:oauth:grant-type:device_code", device_code: "dev-1", client_id: "Iv1.abc", client_secret: "shh", resource: a.url },
    });

    r.connections.setPolicy(c.id, "whoami", "deny");
    const out = await (await call("POST", `/connections/${c.id}/signout`)).json();
    expect(out).toMatchObject({ status: "needs_auth", signedIn: false, clientId: "Iv1.abc", tools: [{ policy: "deny" }] });
    expect(listedWith).toEqual(["gho_1"]);
  } finally {
    await a.server.stop(true);
  }
});

test("a refused sign-in and an expired code each end the wait with the reason, ready to start again", async () => {
  const a = authServer({ device: { expires_in: 12 } });
  const { r, call, done } = await setUp();
  await using _ = r;
  try {
    const c = await r.connections.add({ name: "github", url: a.url });
    await call("PATCH", `/connections/${c.id}`, { clientId: "Iv1.abc" });

    a.tokens.push({ body: { error: "access_denied" } });
    await call("POST", `/connections/${c.id}/authorize`);
    expect(await done(c.id)).toMatchObject({ status: "needs_auth", device: null, error: "The sign-in was refused at the provider." });

    a.tokens.push({ status: 400, body: { error: "expired_token" } });
    await call("POST", `/connections/${c.id}/authorize`);
    expect(await done(c.id)).toMatchObject({ status: "needs_auth", device: null, error: "The code expired before it was entered. Start again." });

    // Nobody enters the code: the wait ends by the clock.
    await call("POST", `/connections/${c.id}/authorize`);
    expect(await done(c.id)).toMatchObject({ status: "needs_auth", device: null, error: "The code expired before it was entered. Start again." });
  } finally {
    await a.server.stop(true);
  }
});

test("a restart in the middle of a device sign-in leaves the code shown as no longer waiting", async () => {
  const a = authServer();
  const dir = tempDir();
  const first = await setUp({ dir, hang: true });
  const c = await first.r.connections.add({ name: "github", url: a.url });
  await first.call("PATCH", `/connections/${c.id}`, { clientId: "Iv1.abc" });
  await first.call("POST", `/connections/${c.id}/authorize`);
  expect(first.r.connections.get(c.id).device?.waiting).toBe(true);
  first.r.store.close();

  const second = await setUp({ dir });
  try {
    expect(second.r.connections.get(c.id)).toMatchObject({ status: "needs_auth", clientId: "Iv1.abc", device: { userCode: "WDJB-MJHT", waiting: false } });
    // Starting again asks for a new code and waits on it.
    a.tokens.length = 0;
    a.tokens.push({ body: { access_token: "gho_2", token_type: "bearer" } });
    await second.call("POST", `/connections/${c.id}/authorize`);
    expect(await second.done(c.id)).toMatchObject({ status: "ready", device: null });
  } finally {
    second.r.store.close();
    cleanup(dir);
    await a.server.stop(true);
  }
});

test("a server that names a registration address but will not register Cortex asks for a client ID", async () => {
  const a = authServer({ registration: true });
  const { r, call } = await setUp();
  await using _ = r;
  try {
    const c = await r.connections.add({ name: "notes", url: a.url });
    await call("POST", `/connections/${c.id}/authorize`);
    expect(r.connections.get(c.id)).toMatchObject({ status: "needs_auth", error: expect.stringContaining("client ID") });
  } finally {
    await a.server.stop(true);
  }
});

test("a verification page that is not https is refused, so no other scheme reaches the page as a link", async () => {
  const a = authServer({ device: { verification_uri: "javascript:alert(1)" } });
  const { r, call } = await setUp();
  await using _ = r;
  try {
    const c = await r.connections.add({ name: "github", url: a.url });
    await call("PATCH", `/connections/${c.id}`, { clientId: "Iv1.abc" });
    await call("POST", `/connections/${c.id}/authorize`);
    expect(r.connections.get(c.id).device).toBeNull();
  } finally {
    await a.server.stop(true);
  }
});

/** The real adapter over state kept here, for a server that names its sign-in only in the refusal. */
function headerOnly(o: { device?: Record<string, unknown> } = {}) {
  const a = authServer({ ...o, headerOnly: true });
  let state: ReturnType<OAuthStore["load"]> = {};
  const oauth: OAuthStore = { load: () => structuredClone(state), save: (s) => void (state = s) };
  return {
    a,
    port: mcp({ pick: async () => ["127.0.0.1"] }),
    t: { url: a.url, oauth },
    state: () => state,
    enter: () => void (state = { client: { client_id: "abc" }, clientStatic: true }),
  };
}

test("a server that names its sign-in only in its refusal asks for a client ID, and its device token names the server and is refreshed", async () => {
  const { a, port, t, state, enter } = headerOnly();
  try {
    await expect(port.authorize(t, "https://cortex.example.com/callback")).rejects.toThrow("client ID");
    enter();
    await port.authorize(t, "https://cortex.example.com/callback");
    expect(a.asked.at(-1)).toEqual({ path: "/device", form: { client_id: "abc", scope: "profile", resource: a.url } });
    a.tokens.push({ body: { access_token: "stale", refresh_token: "again", token_type: "bearer" } }, { body: { access_token: "fresh", token_type: "bearer" } });
    expect(await port.pollAuthorize!(t)).toBe(true);
    expect(await port.listTools(t)).toEqual([]);
    expect(a.asked.at(-1)!.form).toMatchObject({ grant_type: "refresh_token", refresh_token: "again", resource: a.url });
    expect(state().tokens).toMatchObject({ access_token: "fresh" });
  } finally {
    await a.server.stop(true);
  }
});

test("a client that may not sign in by code goes through the browser, and the way back finds the same authorization server", async () => {
  const { a, port, t, state, enter } = headerOnly({ device: { error: "invalid_grant" } });
  try {
    enter();
    const r = (await port.authorize(t, "https://cortex.example.com/callback")) as { url: string };
    expect(Object.fromEntries(new URL(r.url).searchParams)).toMatchObject({ client_id: "abc", scope: "profile", resource: a.url });
    a.tokens.push({ body: { access_token: "fresh", token_type: "bearer" } });
    await port.finishAuthorize(t, "code-1");
    expect(a.asked.at(-1)!.form).toMatchObject({ code: "code-1", resource: a.url });
    expect(state().tokens).toMatchObject({ access_token: "fresh" });
  } finally {
    await a.server.stop(true);
  }
});

test("two calls that find the token expired renew it once, since a server may cancel a refresh token used twice", async () => {
  const { a, port, t, state, enter } = headerOnly();
  try {
    enter();
    state().tokens = { access_token: "stale", refresh_token: "once", token_type: "bearer" };
    state().redirectUrl = "https://cortex.example.com/callback";
    a.tokens.push({ body: { access_token: "fresh", refresh_token: "next", token_type: "bearer" } }, { status: 400, body: { error: "invalid_grant" } });
    expect(await Promise.all([port.listTools(t), port.listTools(t)])).toEqual([[], []]);
    expect(a.asked.filter((x) => x.path === "/token")).toHaveLength(1);
    expect(state().tokens).toMatchObject({ access_token: "fresh", refresh_token: "next" });
  } finally {
    await a.server.stop(true);
  }
});

test("a renewal the token endpoint could not answer keeps the sign-in, and the next call renews it", async () => {
  const { a, port, t, state, enter } = headerOnly();
  try {
    enter();
    state().tokens = { access_token: "stale", refresh_token: "again", token_type: "bearer" };
    state().redirectUrl = "https://cortex.example.com/callback";
    a.tokens.push({ status: 503, body: {} }, { body: { access_token: "fresh", token_type: "bearer" } });
    const e = await port.listTools(t).catch((x) => x);
    expect(e).toBeInstanceOf(Error);
    expect(e).not.toBeInstanceOf(NeedsAuth);
    expect(await port.listTools(t)).toEqual([]);

    // A refused one does need the user.
    state().tokens = { access_token: "stale", refresh_token: "used", token_type: "bearer" };
    a.tokens.push({ status: 400, body: { error: "invalid_grant" } });
    await expect(port.listTools(t)).rejects.toBeInstanceOf(NeedsAuth);
  } finally {
    await a.server.stop(true);
  }
});

test("a refused Authorization header is reported as that, never replaced by a sign-in it would override", async () => {
  const { a, port, t, state } = headerOnly();
  try {
    state().tokens = { access_token: "stale", refresh_token: "again", token_type: "bearer" };
    const own = { ...t, headers: { Authorization: "Bearer expired" } };
    await expect(port.listTools(own)).rejects.toThrow("refused the Authorization header");
    await expect(port.authorize(own, "https://cortex.example.com/callback")).rejects.toThrow("refused the Authorization header");
    expect(a.asked).toEqual([]);
  } finally {
    await a.server.stop(true);
  }
});

// Bodies as GitHub documents them ("Authorizing OAuth apps", device flow): errors come with status 200.
const GITHUB_DOCS = "https://docs.github.com/developers/apps/authorizing-oauth-apps#error-codes-for-the-device-flow";
const github = (answers: (Record<string, unknown> | "drop" | 502)[]) => {
  const sent: Record<string, string>[] = [];
  const fetchFn = (async (_url: string, init: RequestInit) => {
    sent.push({ accept: new Headers(init.headers).get("accept") ?? "", ...Object.fromEntries(init.body as URLSearchParams) });
    const a = answers.shift();
    if (a === "drop") throw new TypeError("fetch failed");
    return a === 502 ? new Response("Bad Gateway", { status: 502 }) : Response.json(a);
  }) as unknown as typeof fetch;
  return { fetchFn, sent };
};
const start = async (fetchFn: typeof fetch) =>
  (await startDevice({
    endpoint: "https://github.com/login/device/code",
    tokenEndpoint: "https://github.com/login/oauth/access_token",
    client: { client_id: "Iv1.abc" },
    scope: "repo read:user",
    fetch: fetchFn,
    now: 1_000,
  }))!;

test("GitHub's device answers: the code, pending, slow_down with its new interval, then a token", async () => {
  const g = github([
    { device_code: "3584d83530557fdd1f46af8289938c8ef79f9dc5", user_code: "WDJB-MJHT", verification_uri: "https://github.com/login/device", expires_in: 900, interval: 5 },
    { error: "authorization_pending", error_description: "The authorization request is still pending.", error_uri: GITHUB_DOCS },
    { error: "slow_down", error_description: "Too many requests have been made in the same timeframe.", error_uri: GITHUB_DOCS, interval: 10 },
    { access_token: "gho_16C7e42F292c6912E7710c838347Ae178B4a", token_type: "bearer", scope: "repo,read:user" },
  ]);
  const d = await start(g.fetchFn);
  expect(d).toEqual({
    deviceCode: "3584d83530557fdd1f46af8289938c8ef79f9dc5",
    userCode: "WDJB-MJHT",
    verificationUri: "https://github.com/login/device",
    intervalSec: 5,
    expiresAt: 901_000,
    tokenEndpoint: "https://github.com/login/oauth/access_token",
  });
  // GitHub answers form-encoded unless JSON is asked for.
  expect(g.sent[0]).toEqual({ accept: "application/json", client_id: "Iv1.abc", scope: "repo read:user" });

  expect(await pollDevice(d, { client_id: "Iv1.abc" }, g.fetchFn)).toEqual({ wait: d });
  const slowed = await pollDevice(d, { client_id: "Iv1.abc" }, g.fetchFn);
  expect(slowed).toEqual({ wait: { ...d, intervalSec: 10 } });
  expect(await pollDevice(d, { client_id: "Iv1.abc" }, g.fetchFn)).toEqual({ tokens: { access_token: "gho_16C7e42F292c6912E7710c838347Ae178B4a", token_type: "bearer", scope: "repo,read:user" } });
  expect(g.sent.at(-1)).toEqual({ accept: "application/json", grant_type: "urn:ietf:params:oauth:grant-type:device_code", device_code: d.deviceCode, client_id: "Iv1.abc" });
});

test("GitHub's refusals each end the sign-in with a reason, and a dropped connection or a 502 keeps waiting", async () => {
  const d = await start(github([{ device_code: "d", user_code: "WDJB-MJHT", verification_uri: "https://github.com/login/device", expires_in: 900, interval: 5 }]).fetchFn);
  const g = github([
    "drop",
    502,
    { error: "slow_down" },
    { error: "expired_token", error_description: "The device code has expired.", error_uri: GITHUB_DOCS },
    { error: "access_denied", error_description: "The authorization request was denied.", error_uri: GITHUB_DOCS },
    { error: "incorrect_device_code", error_description: "The device_code provided is not valid.", error_uri: GITHUB_DOCS },
    { error: "incorrect_client_credentials", error_description: "The client_id and/or client_secret passed are incorrect.", error_uri: GITHUB_DOCS },
  ]);
  const poll = () => pollDevice(d, { client_id: "Iv1.abc" }, g.fetchFn);
  expect(await poll()).toEqual({ wait: d });
  expect(await poll()).toEqual({ wait: d });
  // slow_down without an interval adds 5 seconds, as RFC 8628 says.
  expect(await poll()).toEqual({ wait: { ...d, intervalSec: 10 } });
  await expect(poll()).rejects.toThrow("The code expired before it was entered. Start again.");
  await expect(poll()).rejects.toThrow("The sign-in was refused at the provider.");
  await expect(poll()).rejects.toThrow("The device_code provided is not valid.");
  await expect(poll()).rejects.toThrow("The client_id and/or client_secret passed are incorrect.");
});
