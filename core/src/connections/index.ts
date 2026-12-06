// Connections (MCP servers): add, authorize, list tools, per-tool policy and which projects offer them,
// and the mcp__<service>__<tool> tools a task is offered. Credentials stay sealed on the row and never reach the box.
import { z } from "zod";
import type { ConnectionInput, ConnectionSummary, ConnectionToolSummary, RuleVerdict } from "@cortex/shared";
import type { Connection, ConnectionTool, Store } from "../store/index.ts";
import { NeedsAuth, type ConnectionTarget, type Connections as Port, type OAuthState, type OAuthStore } from "../ports/connections.ts";
import type { Vault } from "../vault/index.ts";
import { allowingHost, type UrlGuard } from "../net/ssrf.ts";
import { defineTool, type ToolSpec } from "../tools/index.ts";

export type Connections = ReturnType<typeof createConnections>;

export class Invalid extends Error {}

const NAME = /^[a-z][a-z0-9_-]{0,23}$/;
const LIST_MS = 15_000;

/** A tool name the model can call: [a-zA-Z0-9_-], at most 64 characters. */
export const toolNameOf = (service: string, tool: string) => `mcp__${service}__${tool.replace(/[^a-zA-Z0-9_-]/g, "_")}`.slice(0, 64);

/** What Auto does with a call when the tool has no policy of its own. */
export const autoGate = (t: Pick<ConnectionTool, "readOnly" | "destructive" | "openWorld">): ConnectionToolSummary["gate"] => (t.readOnly ? "run" : t.destructive || t.openWorld ? "ask" : "review");

export function createConnections(o: { store: Store; vault: Vault; port: Port; guard: UrlGuard }) {
  const { store, vault, port } = o;

  const credentials = (c: Connection): { token?: string; oauth?: OAuthState } => (c.credentials ? JSON.parse(vault.open(c.credentials)) : {});
  const oauthStore = (id: string): OAuthStore => ({
    load: () => {
      const c = store.connection(id);
      return c ? (credentials(c).oauth ?? {}) : {};
    },
    save: (s) => store.setConnection(id, { credentials: vault.seal(JSON.stringify({ oauth: s })) }),
  });

  const guardFor = (c: Pick<Connection, "allowHost">): UrlGuard => (c.allowHost ? allowingHost(c.allowHost, o.guard) : o.guard);
  const target = (c: Connection): ConnectionTarget => {
    const local = c.allowHost ? { allowHost: c.allowHost } : {};
    if (c.auth === "oauth") return { url: c.url, oauth: oauthStore(c.id), ...local };
    const token = c.auth === "token" ? credentials(c).token : undefined;
    if (!token) return { url: c.url, ...local };
    const header = c.header || "Authorization";
    return { url: c.url, headers: { [header]: header.toLowerCase() === "authorization" ? `Bearer ${token}` : token }, ...local };
  };

  const summary = (c: Connection): ConnectionSummary => ({
    id: c.id,
    name: c.name,
    url: c.url,
    allowHost: c.allowHost,
    auth: c.auth,
    header: c.header,
    hasCredentials: !!c.credentials,
    status: c.status,
    error: c.error,
    listedAt: c.listedAt,
    tools: store.connectionTools(c.id).map((t) => ({
      name: t.name,
      toolName: toolNameOf(c.name, t.name),
      description: t.description,
      readOnly: t.readOnly,
      destructive: t.destructive,
      openWorld: t.openWorld,
      policy: t.policy,
      gate: autoGate(t),
    })),
    projectIds: store.connectionProjects(c.id),
  });

  const need = (id: string) => {
    const c = store.connection(id);
    if (!c) throw new Invalid("No such connection.");
    return c;
  };

  const api = {
    list: (): ConnectionSummary[] => store.connections().map(summary),
    get: (id: string): ConnectionSummary => summary(need(id)),

    /** Saves the row, then lists its tools; an OAuth connection waits for Authorize. */
    async add(i: ConnectionInput): Promise<ConnectionSummary> {
      const name = i.name.trim().toLowerCase();
      if (!NAME.test(name)) throw new Invalid("Name it with lowercase letters, digits, - or _, starting with a letter (at most 24).");
      if (store.connectionNameTaken(name)) throw new Invalid(`A connection named ${name} exists.`);
      if (!URL.canParse(i.url.trim())) throw new Invalid(`${i.url} is not a valid URL.`);
      const allowHost = i.allowLocal ? new URL(i.url.trim()).host.toLowerCase() : null;
      try {
        await guardFor({ allowHost })(i.url.trim());
      } catch (e) {
        throw new Invalid(`${e instanceof Error ? e.message : String(e)}${allowHost ? "" : " For a server on this machine or the local network, turn on Allow local network address."}`);
      }
      if (i.auth === "token" && !i.token) throw new Invalid("Enter the token.");
      const header = i.auth === "token" ? i.header?.trim() || "Authorization" : null;
      if (header && !/^[A-Za-z0-9-]{1,64}$/.test(header)) throw new Invalid("The header name takes letters, digits and -.");
      const c = store.createConnection({ name, url: i.url.trim(), auth: i.auth, header, credentials: i.auth === "token" ? vault.seal(JSON.stringify({ token: i.token })) : null });
      if (allowHost) store.setConnection(c.id, { allowHost });
      if (c.auth === "oauth") {
        store.setConnection(c.id, { status: "needs_auth" });
        return api.get(c.id);
      }
      return api.refresh(c.id);
    },

    remove: (id: string) => store.deleteConnection(id),

    /** Lets the connection reach its own host on a private or local address, and nothing else there; then lists its tools again. */
    async setAllowLocal(id: string, on: boolean): Promise<ConnectionSummary> {
      const c = need(id);
      store.setConnection(id, { allowHost: on ? new URL(c.url).host.toLowerCase() : null });
      return api.refresh(id);
    },

    setToken(id: string, token: string) {
      const c = need(id);
      if (c.auth !== "token") throw new Invalid("This connection does not use a token.");
      store.setConnection(id, { credentials: vault.seal(JSON.stringify({ token })) });
    },

    /** Lists the server's tools again; a server that wants authorization marks the row for it. */
    async refresh(id: string): Promise<ConnectionSummary> {
      const c = need(id);
      try {
        await guardFor(c)(c.url);
        const tools = await port.listTools(target(c), AbortSignal.timeout(LIST_MS));
        store.tx(() => {
          store.replaceConnectionTools(id, tools);
          store.setConnection(id, { status: "ready", error: null });
        });
      } catch (e) {
        const needsAuth = e instanceof NeedsAuth;
        const msg = e instanceof Error && e.name === "TimeoutError" ? `No answer from ${c.url} in ${LIST_MS / 1000} s.` : e instanceof Error ? e.message : String(e);
        store.setConnection(id, { status: needsAuth ? "needs_auth" : "error", error: msg });
      }
      return api.get(id);
    },

    /** The URL to send the browser to, or null when the stored tokens already work. */
    async authorize(id: string, origin: string): Promise<string | null> {
      const c = need(id);
      if (c.auth !== "oauth") throw new Invalid("This connection does not use OAuth.");
      await guardFor(c)(c.url);
      const url = await port.authorize({ url: c.url, oauth: oauthStore(id) }, `${origin.replace(/\/+$/, "")}/api/connections/${id}/oauth/callback`);
      if (!url) await api.refresh(id);
      return url;
    },

    /** Checks the state against the flow this connection started, so a link from elsewhere cannot complete one. */
    async finishAuthorize(id: string, code: string, state: string | undefined): Promise<ConnectionSummary> {
      const c = need(id);
      const pending = oauthStore(id).load();
      if (!state || !pending.state || state !== pending.state) throw new Invalid("This authorization was not started here, or it was already used. Start it again from Settings.");
      await port.finishAuthorize({ url: c.url, oauth: oauthStore(id) }, code);
      return api.refresh(id);
    },

    setPolicy(id: string, tool: string, policy: RuleVerdict | null) {
      need(id);
      if (!store.setToolPolicy(id, tool, policy)) throw new Invalid("No such tool on this connection.");
    },

    setProjects(id: string, projectIds: string[]) {
      need(id);
      store.setConnectionProjects(id, projectIds);
    },

    /** The tools a project's tasks are offered: every tool of each ready connection it offers, except denied ones. */
    toolsFor(projectId: string): ToolSpec[] {
      const out: ToolSpec[] = [];
      const seen = new Set<string>();
      for (const c of store.projectConnections(projectId))
        for (const t of store.connectionTools(c.id)) {
          const name = toolNameOf(c.name, t.name);
          if (t.policy === "deny" || seen.has(name)) continue;
          seen.add(name);
          out.push(api.spec(c.id, t.name, name, t.description, t.schema));
        }
      return out;
    },

    /** A connection tool's spec. Its gate reads the live row, so a policy change applies to the next call. */
    spec(connectionId: string, tool: string, name: string, description: string, schema: Record<string, unknown>): ToolSpec {
      const service = store.connection(connectionId)?.name ?? "connection";
      return defineTool({
        name,
        description: `${description || tool} (through the ${service} connection)`.slice(0, 1024),
        schema: z.record(z.string(), z.unknown()),
        parameters: schema.type === "object" ? schema : { type: "object", properties: {} },
        gate(args) {
          const t = store.connectionTools(connectionId).find((x) => x.name === tool);
          // A tool the connection no longer lists is treated as one that may write.
          return { kind: "connection", service, tool, readOnly: t?.readOnly ?? false, destructive: t?.destructive ?? true, openWorld: t?.openWorld ?? true, policy: t?.policy ?? null, args };
        },
        async run(args, ctx) {
          const c = store.connection(connectionId);
          if (!c) return { ok: false, output: `The ${service} connection was removed.` };
          try {
            await guardFor(c)(c.url);
            return await port.call(target(c), tool, args, ctx.signal);
          } catch (e) {
            if (e instanceof NeedsAuth) store.setConnection(connectionId, { status: "needs_auth", error: e.message });
            throw e;
          }
        },
      });
    },
  };
  return api;
}
