// Connections (MCP servers, mail accounts, calendar links, the user's browser): add, edit, authorize, list tools, per-tool policy and which projects offer them.
// Credentials stay sealed on the row and never reach the box.
import {
  CONNECTION_NAME,
  globMatches,
  noAnswer,
  oauthCallback,
  renamedTool,
  timedOut,
  toolNameOf,
  type ConnectionEdit,
  type ConnectionInput,
  type ConnectionSummary,
  type LinkState,
  type MailboxInfo,
  type RuleVerdict,
} from "@cortex/shared";
import { plainError } from "../net/errors.ts";
import type { Store } from "../store/index.ts";
import { NeedsAuth, alwaysAsks, kindOf, type AuthStart, type Connections as Port } from "../ports/connections.ts";
import type { Vault } from "../vault/index.ts";
import type { UrlGuard } from "../net/ssrf.ts";
import { createAccess } from "./access.ts";
import { createDeviceSignIns } from "./device.ts";
import { Invalid, cleanAddresses, cleanMailboxes, cleanHeaders } from "./input.ts";
import { createSummary } from "./summary.ts";
import { createConnectionTools } from "./tools.ts";

export type Connections = ReturnType<typeof createConnections>;

export { Invalid };

const LIST_MS = 15_000;

/** `sleep` waits between asks of a device sign-in; tests replace it and `now`. */
export function createConnections(o: {
  store: Store;
  vault: Vault;
  port: Port;
  guard: UrlGuard;
  now: () => number;
  sleep?: (ms: number) => Promise<void>;
  callMs: () => number;
  linked: (id: string) => LinkState;
}) {
  const { store, vault, port, now } = o;
  const access = createAccess({ store, vault, guard: o.guard });
  const { credentials, seal, oauthStore, guardFor, probe, check, target, mcpTarget } = access;
  const device = createDeviceSignIns({ store, port, access, now, sleep: o.sleep ?? ((ms: number) => Bun.sleep(ms)), signedIn: (id) => api.refresh(id) });
  const summary = createSummary({ store, access, device, now, linked: o.linked });
  const tools = createConnectionTools({ store, port, access, callMs: o.callMs });

  const need = (id: string) => {
    const c = store.connection(id);
    if (!c) throw new Invalid("No such connection.");
    return c;
  };

  const freeName = (raw: string): string => {
    const name = raw.trim().toLowerCase();
    if (!CONNECTION_NAME.test(name)) throw new Invalid("Name it with lowercase letters, digits, - or _, starting with a letter (at most 24).", "name");
    if (store.connectionNameTaken(name)) throw new Invalid(`A connection named ${name} exists.`, "name");
    return name;
  };

  const api = {
    /** Saves a browser the user just connected. A name already taken gets a number. */
    addBrowser(name: string, label: string): string {
      let free = name;
      for (let n = 2; store.connectionNameTaken(free); n++) free = `${name.slice(0, 20)}-${n}`;
      const c = store.createConnection({
        name: free,
        url: `browser:${encodeURIComponent(label)}`,
        credentials: null,
        allowHost: null,
      });
      store.setConnection(c.id, { status: "ready" });
      return c.id;
    },

    isBrowser(id: string): boolean {
      const c = store.connection(id);
      return !!c && kindOf(c.url) === "browser";
    },

    list: (): ConnectionSummary[] => store.connections().map(summary),
    get: (id: string): ConnectionSummary => summary(need(id)),

    /** Mail only: every folder the account has, before the connection is saved, to choose the allowlist from. Fails with the server's own words. */
    async mailboxes(i: Pick<ConnectionInput, "url" | "token" | "allowLocal">): Promise<MailboxInfo[]> {
      const url = i.url.trim();
      if (kindOf(url) !== "mail" || !URL.canParse(url) || !new URL(url).username) throw new Invalid("A mail address reads imaps://user@host:993.");
      if (!i.token) throw new Invalid("Enter the app password.");
      const allowHost = i.allowLocal ? new URL(url).host.toLowerCase() : null;
      const signal = AbortSignal.timeout(LIST_MS);
      try {
        await guardFor({ allowHost })(probe(url));
        return (await port.mailboxes?.({ url, secret: i.token, ...(allowHost ? { allowHost } : {}) }, signal)) ?? [];
      } catch (e) {
        throw new Invalid(timedOut(signal) ? noAnswer(new URL(url).host, LIST_MS) : e instanceof Error ? e.message : String(e));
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

    /** Saves the row, then lists its tools, which tells whether the server wants a sign-in. */
    async add(i: ConnectionInput): Promise<ConnectionSummary> {
      const name = freeName(i.name);
      const url = i.url.trim();
      if (!URL.canParse(url)) throw new Invalid(`${i.url} is not a valid URL.`, "url");
      const kind = kindOf(url);
      if (kind === "browser") throw new Invalid("Connect a browser from its extension.", "url");
      const allowHost = i.allowLocal ? new URL(url).host.toLowerCase() : null;
      try {
        await guardFor({ allowHost })(probe(url));
      } catch (e) {
        throw new Invalid(`${e instanceof Error ? e.message : String(e)}${allowHost ? "" : " For a server on this machine or the local network, turn on Allow local network address."}`, "url");
      }
      if (kind === "mail") {
        if (!new URL(url).username) throw new Invalid("A mail address reads imaps://user@host:993.");
        if (!i.token) throw new Invalid("Enter the app password.");
        const scope = { mailboxes: cleanMailboxes(i.mailboxes ?? []), addresses: cleanAddresses(i.addresses ?? []) };
        const c = store.createConnection({ name, url, credentials: seal({ token: i.token }), allowHost });
        store.setMailScope(c.id, scope);
        return api.refresh(c.id);
      }
      if (kind === "calendar") {
        // The link is the credential: it is sealed, and the row keeps only its host.
        const link = new URL(url);
        const c = store.createConnection({ name, url: `${link.protocol}//${link.host}`, credentials: seal({ token: link.href }), allowHost });
        return api.refresh(c.id);
      }
      const c = store.createConnection({ name, url, credentials: i.headers ? seal({ headers: cleanHeaders(i.headers) }) : null, allowHost });
      return api.refresh(c.id);
    },

    /** Changes an MCP connection's headers or its client; tool settings and projects stay. */
    async edit(id: string, e: ConnectionEdit): Promise<ConnectionSummary> {
      const c = need(id);
      if (kindOf(c.url) !== "mcp") throw new Invalid("Only an MCP server's sign-in can be changed.");
      const was = credentials(c);
      const next = { ...was };
      if (e.headers) next.headers = cleanHeaders(e.headers, was.headers);
      if (e.clientId !== undefined) {
        const had = was.oauth?.clientStatic ? was.oauth.client : undefined;
        const clientId = e.clientId.trim();
        const secret = e.clientSecret || (clientId === had?.client_id ? had?.client_secret : undefined);
        // Another client means another sign-in: tokens and any flow in progress go with the old one.
        device.cancel(id);
        next.oauth = clientId ? { client: { client_id: clientId, ...(secret ? { client_secret: secret } : {}) }, clientStatic: true } : {};
      }
      store.setConnection(id, { credentials: seal(next) });
      return api.refresh(id);
    },

    /** Forgets the sign-in; the client, tool settings and projects stay for the next one. */
    async signOut(id: string): Promise<ConnectionSummary> {
      need(id);
      device.cancel(id);
      const { client, clientStatic, redirectUrl } = oauthStore(id).load();
      oauthStore(id).save({ client, clientStatic, redirectUrl });
      return api.refresh(id);
    },

    /** Rules and watches name a connection's tools, so they are renamed with it: a deny must keep holding. */
    rename(id: string, raw: string): ConnectionSummary {
      const c = need(id);
      if (raw.trim().toLowerCase() === c.name) return api.get(id);
      const name = freeName(raw);
      const names = store.connections().map((x) => x.name);
      const from = { name: c.name, tools: store.connectionTools(id).map((t) => t.name) };
      const renamed = (tool: string) => renamedTool(tool, from, name, names);
      if (store.allPending().some((a) => renamed(a.tool))) throw new Invalid(`A task waits for your answer about ${c.name}. Answer it, then rename.`, "name");
      // By the gate's own matching, over every connection: a pattern can cover part of a name, a shortened one, or several connections. "any" stands for tools not listed yet.
      const calls = store
        .connections()
        .flatMap((x) => ["any", ...store.connectionTools(x.id).map((t) => t.name)].map((t) => [toolNameOf(x.name, t), toolNameOf(x.id === id ? name : x.name, t)] as const));
      for (const rule of store.rules()) {
        const was = rule.tool.trim();
        const now = renamed(was) ?? was;
        if (calls.some(([before, after]) => globMatches(was, before) !== globMatches(now, after)))
          throw new Invalid(`The rule ${rule.verdict} ${rule.tool} would match different tools. Delete it in Settings, Permissions, rename, then add it for the new name.`, "name");
      }
      store.tx(() => {
        store.setConnection(id, { name });
        for (const rule of store.rules()) {
          const tool = renamed(rule.tool.trim());
          if (tool) store.setRuleTool(rule.id, tool);
        }
        for (const w of store.schedules()) {
          const tool = w.source && renamed(w.source.tool);
          if (tool) store.updateSchedule(w.id, { source: { ...w.source!, tool } });
        }
      });
      return api.get(id);
    },

    /** Its rules go too, or one added later under its name would start with them; a deny or ask that also covers another connection stays. */
    remove(id: string): boolean {
      const c = store.connection(id);
      if (!c) return false;
      const from = { name: c.name, tools: store.connectionTools(id).map((t) => t.name) };
      const names = store.connections().map((x) => x.name);
      // "any" stands for tools not listed yet.
      const others = store
        .connections()
        .filter((x) => x.id !== id)
        .flatMap((x) => ["any", ...store.connectionTools(x.id).map((t) => t.name)].map((t) => toolNameOf(x.name, t)));
      return store.tx(() => {
        for (const rule of store.rules()) {
          const tool = rule.tool.trim();
          if (renamedTool(tool, from, c.name, names) !== null && (rule.verdict === "allow" || !others.some((t) => globMatches(tool, t)))) store.deleteRule(rule.id);
        }
        return store.deleteConnection(id);
      });
    },

    /** Lets the connection reach its own host on a private or local address, and nothing else there; then lists its tools again. */
    async setAllowLocal(id: string, on: boolean): Promise<ConnectionSummary> {
      const c = need(id);
      if (kindOf(c.url) === "browser") throw new Invalid("A browser has no address to allow.");
      store.setConnection(id, { allowHost: on ? new URL(c.url).host.toLowerCase() : null });
      return api.refresh(id);
    },

    setToken(id: string, token: string) {
      const c = need(id);
      if (kindOf(c.url) !== "mail") throw new Invalid("Only a mail connection has an app password.");
      store.setConnection(id, { credentials: seal({ token }) });
    },

    /** Lists the server's tools again; a server that wants authorization marks the row for it. */
    async refresh(id: string): Promise<ConnectionSummary> {
      const c = need(id);
      if (kindOf(c.url) === "browser") return api.get(id);
      const signal = AbortSignal.timeout(LIST_MS);
      try {
        await check(c);
        const tools = await port.listTools(target(c), signal);
        store.tx(() => {
          store.replaceConnectionTools(id, tools);
          store.setConnection(id, { status: "ready", error: null });
        });
      } catch (e) {
        const refused = e instanceof NeedsAuth;
        const msg = timedOut(signal) ? noAnswer(new URL(c.url).host, LIST_MS) : plainError(e, c.url);
        // Before the first sign-in there is nothing wrong to report.
        const first = refused && !credentials(c).oauth?.tokens && !credentials(c).headers;
        store.setConnection(id, { status: refused ? "needs_auth" : "error", error: first ? null : msg });
      }
      return api.get(id);
    },

    /** Where the browser goes, or the code to type while core asks for the tokens; null when neither is needed, or when the row now says why it could not start. */
    async authorize(id: string, origin: string): Promise<AuthStart | null> {
      const c = need(id);
      if (kindOf(c.url) !== "mcp") throw new Invalid("Only an MCP server is signed in to this way.");
      await guardFor(c)(c.url);
      device.cancel(id);
      let start: AuthStart | null;
      try {
        start = await port.authorize(mcpTarget(c), oauthCallback(origin, id));
      } catch (e) {
        store.setConnection(id, { status: "needs_auth", error: plainError(e, c.url) });
        return null;
      }
      if (!start) await api.refresh(id);
      else if ("device" in start) {
        store.setConnection(id, { status: "needs_auth", error: null });
        device.start(id);
      }
      return start;
    },

    /** Checks the state against the flow this connection started, so a link from elsewhere cannot complete one. */
    async finishAuthorize(id: string, code: string, state: string | undefined): Promise<ConnectionSummary> {
      const c = need(id);
      const pending = oauthStore(id).load();
      if (!state || !pending.state || state !== pending.state) throw new Invalid("This authorization was not started here, or it was already used. Start it again from Settings.");
      await port.finishAuthorize(mcpTarget(c), code).catch((e) => {
        store.setConnection(id, { status: "needs_auth", error: plainError(e, c.url) });
        throw e;
      });
      return api.refresh(id);
    },

    setPolicy(id: string, tool: string, policy: RuleVerdict | null) {
      const c = need(id);
      if (policy === "allow" && alwaysAsks(c.url, tool)) throw new Invalid("Sending mail always asks, so it cannot be allowed.");
      if (!store.setToolPolicy(id, tool, policy)) throw new Invalid("No such tool on this connection.");
    },

    setProjects(id: string, projectIds: string[]) {
      need(id);
      store.setConnectionProjects(id, projectIds);
    },

    toolsFor: tools.toolsFor,
    spec: tools.spec,
  };
  return api;
}
