// Connections (MCP servers, mail accounts, calendar links): add, authorize, list tools, per-tool policy and which projects offer them,
// and the mcp__<service>__<tool> tools a task is offered. Credentials stay sealed on the row and never reach the box.
import { z } from "zod";
import { EVERY_MAILBOX, badAddressPattern, type ConnectionEdit, type ConnectionInput, type ConnectionSummary, type ConnectionToolSummary, type MailboxInfo, type RuleVerdict } from "@cortex/shared";
import type { Connection, ConnectionTool, Store } from "../store/index.ts";
import { NeedsAuth, NeedsClient, kindOf, type AuthStart, type ConnectionTarget, type Connections as Port, type OAuthState, type OAuthStore } from "../ports/connections.ts";
import type { Vault } from "../vault/index.ts";
import { allowingHost, type UrlGuard } from "../net/ssrf.ts";
import { defineTool, type ToolSpec } from "../tools/index.ts";

export type Connections = ReturnType<typeof createConnections>;

export class Invalid extends Error {}
export { NeedsClient };

const NAME = /^[a-z][a-z0-9_-]{0,23}$/;
/** Address patterns, each checked; one that is not an address or matches nearly everything is refused. */
const cleanAddresses = (list: string[]): string[] => {
  const all = [...new Set(list.map((a) => a.trim().toLowerCase()).filter(Boolean))];
  for (const a of all) {
    const why = badAddressPattern(a);
    if (why) throw new Invalid(why);
  }
  return all;
};
/** The header a token is sent in; none for other sign-ins. */
function headerFor(i: { auth: ConnectionInput["auth"]; header?: string | null }): string | null {
  const header = i.auth === "token" ? i.header?.trim() || "Authorization" : null;
  if (header && !/^[A-Za-z0-9-]{1,64}$/.test(header)) throw new Invalid("The header name takes letters, digits and -.");
  return header;
}
/** Choosing every folder replaces any other choice. */
const cleanMailboxes = (list: string[]): string[] => {
  const all = [...new Set(list.map((m) => m.trim()).filter(Boolean))];
  return all.includes(EVERY_MAILBOX) ? [EVERY_MAILBOX] : all;
};
const LIST_MS = 15_000;

/** A tool name the model can call: [a-zA-Z0-9_-], at most 64 characters. */
export const toolNameOf = (service: string, tool: string) => `mcp__${service}__${tool.replace(/[^a-zA-Z0-9_-]/g, "_")}`.slice(0, 64);

/** What Auto does with a call when the tool has no policy of its own. */
export const autoGate = (t: Pick<ConnectionTool, "readOnly" | "destructive" | "openWorld">): ConnectionToolSummary["gate"] => (t.readOnly ? "run" : t.destructive || t.openWorld ? "ask" : "review");

/** `sleep` waits between asks of a device sign-in; tests replace it and `now`. */
export function createConnections(o: { store: Store; vault: Vault; port: Port; guard: UrlGuard; now?: () => number; sleep?: (ms: number) => Promise<void> }) {
  const { store, vault, port } = o;
  const now = o.now ?? Date.now;
  const sleep = o.sleep ?? ((ms: number) => Bun.sleep(ms));
  // Device sign-ins this process is asking about. Not kept across a restart: the row then offers to start again.
  const asking = new Map<string, symbol>();

  const credentials = (c: Connection): { token?: string; oauth?: OAuthState } => (c.credentials ? JSON.parse(vault.open(c.credentials)) : {});
  const oauthStore = (id: string): OAuthStore => ({
    load: () => {
      const c = store.connection(id);
      return c ? (credentials(c).oauth ?? {}) : {};
    },
    save: (s) => store.setConnection(id, { credentials: vault.seal(JSON.stringify({ oauth: s })) }),
  });

  /** Asks for a device sign-in's tokens at the pace the server set, until they come, the code expires or the server refuses. */
  async function ask(id: string) {
    const mine = Symbol(id);
    asking.set(id, mine);
    const live = () => (asking.get(id) === mine ? store.connection(id) : null);
    const stop = (error: string | null) => {
      const s = oauthStore(id).load();
      if (s.device) oauthStore(id).save({ ...s, device: undefined });
      store.setConnection(id, { status: "needs_auth", error });
    };
    try {
      for (;;) {
        const device = live() && oauthStore(id).load().device;
        if (!device) return;
        if (now() >= device.expiresAt) return stop("The code expired before it was entered. Start again.");
        await sleep(device.intervalSec * 1000);
        const c = live();
        if (!c) return;
        if (await port.pollAuthorize?.({ ...target(c), oauth: oauthStore(id) })) {
          asking.delete(id);
          await api.refresh(id);
          return;
        }
      }
    } catch (e) {
      if (live()) stop(e instanceof Error ? e.message : String(e));
    } finally {
      if (asking.get(id) === mine) asking.delete(id);
    }
  }

  const guardFor = (c: Pick<Connection, "allowHost">): UrlGuard => (c.allowHost ? allowingHost(c.allowHost, o.guard) : o.guard);
  /** The address the guard checks: the mail server's host and port, the calendar's link, or the MCP server's URL. */
  const probe = (url: string, secret?: string): string => {
    const kind = kindOf(url);
    if (kind === "calendar") return (secret ?? url).replace(/^webcal/i, "http");
    return kind === "mail" ? `https://${new URL(url).host}/` : url;
  };
  const check = (c: Connection) => guardFor(c)(probe(c.url, credentials(c).token));
  const target = (c: Connection): ConnectionTarget => {
    const local = c.allowHost ? { allowHost: c.allowHost } : {};
    const kind = kindOf(c.url);
    if (kind !== "mcp") return { url: c.url, secret: credentials(c).token ?? "", ...(kind === "mail" ? { mailboxes: c.mailboxes ?? [], addresses: c.addresses ?? [] } : {}), ...local };
    if (c.auth === "oauth") return { url: c.url, oauth: oauthStore(c.id), ...local };
    const token = c.auth === "token" ? credentials(c).token : undefined;
    if (!token) return { url: c.url, ...local };
    const header = c.header || "Authorization";
    return { url: c.url, headers: { [header]: header.toLowerCase() === "authorization" ? `Bearer ${token}` : token }, ...local };
  };

  const summary = (c: Connection): ConnectionSummary => ({
    id: c.id,
    name: c.name,
    kind: kindOf(c.url),
    url: c.url,
    mailboxes: c.mailboxes,
    addresses: c.addresses,
    ...oauthSummary(c),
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

  function oauthSummary(c: Connection): Pick<ConnectionSummary, "clientId" | "device"> {
    const s = c.auth === "oauth" ? credentials(c).oauth : undefined;
    const d = s?.device;
    return {
      clientId: s?.clientStatic ? String(s.client?.client_id ?? "") : null,
      device: d
        ? {
            userCode: d.userCode,
            verificationUri: d.verificationUri,
            verificationUriComplete: d.verificationUriComplete ?? null,
            expiresAt: d.expiresAt,
            waiting: asking.has(c.id) && now() < d.expiresAt,
          }
        : null,
    };
  }

  const need = (id: string) => {
    const c = store.connection(id);
    if (!c) throw new Invalid("No such connection.");
    return c;
  };

  const api = {
    list: (): ConnectionSummary[] => store.connections().map(summary),
    get: (id: string): ConnectionSummary => summary(need(id)),

    /** Mail only: every folder the account has, before the connection is saved, to choose the allowlist from. Fails with the server's own words. */
    async mailboxes(i: Pick<ConnectionInput, "url" | "token" | "allowLocal">): Promise<MailboxInfo[]> {
      const url = i.url.trim();
      if (kindOf(url) !== "mail" || !URL.canParse(url) || !new URL(url).username) throw new Invalid("A mail address reads imaps://user@host:993.");
      if (!i.token) throw new Invalid("Enter the app password.");
      const allowHost = i.allowLocal ? new URL(url).host.toLowerCase() : null;
      try {
        await guardFor({ allowHost })(probe(url));
        return (await port.mailboxes?.({ url, secret: i.token, ...(allowHost ? { allowHost } : {}) }, AbortSignal.timeout(LIST_MS))) ?? [];
      } catch (e) {
        throw new Invalid(e instanceof Error && e.name === "TimeoutError" ? `No answer from ${new URL(url).host} in ${LIST_MS / 1000} s.` : e instanceof Error ? e.message : String(e));
      }
    },

    /** The folders of a saved mail connection. */
    async mailboxesOf(id: string): Promise<MailboxInfo[]> {
      const c = need(id);
      if (kindOf(c.url) !== "mail") throw new Invalid("This is not a mail connection.");
      return api.mailboxes({ url: c.url, token: credentials(c).token ?? null, allowLocal: !!c.allowHost });
    },

    /** Replaces the folders and addresses a mail connection may read and change, then lists its tools again so they name the new ones. */
    async setMailScope(id: string, mailboxes: string[], addresses: string[]): Promise<ConnectionSummary> {
      const c = need(id);
      if (kindOf(c.url) !== "mail") throw new Invalid("This is not a mail connection.");
      store.setMailScope(id, { mailboxes: cleanMailboxes(mailboxes), addresses: cleanAddresses(addresses) });
      return api.refresh(id);
    },

    /** Saves the row, then lists its tools; an OAuth connection waits for Authorize. */
    async add(i: ConnectionInput): Promise<ConnectionSummary> {
      const name = i.name.trim().toLowerCase();
      if (!NAME.test(name)) throw new Invalid("Name it with lowercase letters, digits, - or _, starting with a letter (at most 24).");
      if (store.connectionNameTaken(name)) throw new Invalid(`A connection named ${name} exists.`);
      if (!URL.canParse(i.url.trim())) throw new Invalid(`${i.url} is not a valid URL.`);
      const kind = kindOf(i.url.trim());
      const allowHost = i.allowLocal ? new URL(i.url.trim()).host.toLowerCase() : null;
      try {
        await guardFor({ allowHost })(probe(i.url.trim()));
      } catch (e) {
        throw new Invalid(`${e instanceof Error ? e.message : String(e)}${allowHost ? "" : " For a server on this machine or the local network, turn on Allow local network address."}`);
      }
      if (kind === "mail") {
        if (!new URL(i.url.trim()).username) throw new Invalid("A mail address reads imaps://user@host:993.");
        if (!i.token) throw new Invalid("Enter the app password.");
        const scope = { mailboxes: cleanMailboxes(i.mailboxes ?? []), addresses: cleanAddresses(i.addresses ?? []) };
        const c = store.createConnection({ name, url: i.url.trim(), auth: "token", header: null, credentials: vault.seal(JSON.stringify({ token: i.token })) });
        store.setMailScope(c.id, scope);
        if (allowHost) store.setConnection(c.id, { allowHost });
        return api.refresh(c.id);
      }
      if (kind === "calendar") {
        // The link is the credential: it is sealed, and the row keeps only its host.
        const link = new URL(i.url.trim());
        const c = store.createConnection({ name, url: `${link.protocol}//${link.host}`, auth: "token", header: null, credentials: vault.seal(JSON.stringify({ token: link.href })) });
        if (allowHost) store.setConnection(c.id, { allowHost });
        return api.refresh(c.id);
      }
      if (i.auth === "token" && !i.token) throw new Invalid("Enter the token.");
      const header = headerFor(i);
      const c = store.createConnection({ name, url: i.url.trim(), auth: i.auth, header, credentials: i.auth === "token" ? vault.seal(JSON.stringify({ token: i.token })) : null });
      if (allowHost) store.setConnection(c.id, { allowHost });
      if (c.auth === "oauth") {
        store.setConnection(c.id, { status: "needs_auth" });
        return api.get(c.id);
      }
      return api.refresh(c.id);
    },

    /** Changes how an MCP connection signs in. Credentials of another kind of sign-in are dropped; tool settings and projects stay. */
    async edit(id: string, e: ConnectionEdit): Promise<ConnectionSummary> {
      const c = need(id);
      if (kindOf(c.url) !== "mcp") throw new Invalid("Only an MCP server's sign-in can be changed.");
      const header = headerFor(e);
      if (e.auth === "token") {
        const token = e.token || (c.auth === "token" ? credentials(c).token : undefined);
        if (!token) throw new Invalid("Enter the token.");
        store.setConnection(id, { auth: "token", header, credentials: vault.seal(JSON.stringify({ token })) });
        return api.refresh(id);
      }
      if (e.auth === "none") {
        store.setConnection(id, { auth: "none", header: null, credentials: null });
        return api.refresh(id);
      }
      const was = c.auth === "oauth" ? (credentials(c).oauth ?? {}) : {};
      const had = was.clientStatic ? was.client : undefined;
      const clientId = e.clientId === undefined ? (had?.client_id as string | undefined) : e.clientId?.trim() || undefined;
      const secret = e.clientSecret ? e.clientSecret : clientId && clientId === had?.client_id ? (had?.client_secret as string | undefined) : undefined;
      if (c.auth === "oauth" && clientId === had?.client_id && secret === had?.client_secret) return api.get(id);
      // Another client means another sign-in: tokens and any flow in progress go with the old one.
      asking.delete(id);
      const next: OAuthState = clientId ? { client: { client_id: clientId, ...(secret ? { client_secret: secret } : {}) }, clientStatic: true } : {};
      store.setConnection(id, { auth: "oauth", header: null, credentials: clientId ? vault.seal(JSON.stringify({ oauth: next })) : null, status: "needs_auth", error: null });
      return api.get(id);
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
      if (kindOf(c.url) === "calendar") throw new Invalid("Remove this calendar and add the new link.");
      store.setConnection(id, { credentials: vault.seal(JSON.stringify({ token })) });
    },

    /** Lists the server's tools again; a server that wants authorization marks the row for it. */
    async refresh(id: string): Promise<ConnectionSummary> {
      const c = need(id);
      try {
        await check(c);
        const tools = await port.listTools(target(c), AbortSignal.timeout(LIST_MS));
        store.tx(() => {
          store.replaceConnectionTools(id, tools);
          store.setConnection(id, { status: "ready", error: null });
        });
      } catch (e) {
        const needsAuth = e instanceof NeedsAuth;
        const msg = e instanceof Error && e.name === "TimeoutError" ? `No answer from ${new URL(c.url).host} in ${LIST_MS / 1000} s.` : e instanceof Error ? e.message : String(e);
        store.setConnection(id, { status: needsAuth ? "needs_auth" : "error", error: msg });
      }
      return api.get(id);
    },

    /** Where the browser goes, or the code to type while core asks for the tokens; null when the stored tokens already work. */
    async authorize(id: string, origin: string): Promise<AuthStart | null> {
      const c = need(id);
      if (c.auth !== "oauth") throw new Invalid("This connection does not use OAuth.");
      await guardFor(c)(c.url);
      asking.delete(id);
      const start = await port.authorize({ ...target(c), oauth: oauthStore(id) }, `${origin.replace(/\/+$/, "")}/api/connections/${id}/oauth/callback`);
      if (!start) await api.refresh(id);
      else if ("device" in start) {
        store.setConnection(id, { status: "needs_auth", error: null });
        void ask(id);
      }
      return start;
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
            await check(c);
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
