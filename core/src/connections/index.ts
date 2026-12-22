// Connections (MCP servers, mail accounts, calendar links, the user's browser): add, edit, authorize, list tools, per-tool policy and which projects offer them.
// Credentials stay sealed on the row and never reach the box.
import { noAnswer, timedOut, type ConnectionEdit, type ConnectionInput, type ConnectionSummary, type MailboxInfo, type RuleVerdict } from "@cortex/shared";
import { plainError } from "../net/errors.ts";
import type { Store } from "../store/index.ts";
import { NeedsAuth, NeedsClient, alwaysAsks, kindOf, type AuthStart, type Connections as Port, type OAuthState } from "../ports/connections.ts";
import type { Vault } from "../vault/index.ts";
import type { UrlGuard } from "../net/ssrf.ts";
import { createAccess } from "./access.ts";
import { createDeviceSignIns } from "./device.ts";
import { Invalid, NAME, cleanAddresses, cleanMailboxes, headerFor } from "./input.ts";
import { createSummary, type Linked } from "./summary.ts";
import { createConnectionTools } from "./tools.ts";

export type Connections = ReturnType<typeof createConnections>;

export { Invalid, NeedsClient };

const LIST_MS = 15_000;

/** `sleep` waits between asks of a device sign-in; tests replace it and `now`. */
export function createConnections(o: { store: Store; vault: Vault; port: Port; guard: UrlGuard; now?: () => number; sleep?: (ms: number) => Promise<void>; linked?: Linked }) {
  const { store, vault, port } = o;
  const now = o.now ?? Date.now;
  const access = createAccess({ store, vault, guard: o.guard });
  const { credentials, oauthStore, guardFor, probe, check, target } = access;
  const device = createDeviceSignIns({ store, port, access, now, sleep: o.sleep ?? ((ms: number) => Bun.sleep(ms)), signedIn: (id) => api.refresh(id) });
  const summary = createSummary({ store, access, device, now, ...(o.linked ? { linked: o.linked } : {}) });
  const tools = createConnectionTools({ store, port, access });

  const need = (id: string) => {
    const c = store.connection(id);
    if (!c) throw new Invalid("No such connection.");
    return c;
  };

  const freeName = (raw: string): string => {
    const name = raw.trim().toLowerCase();
    if (!NAME.test(name)) throw new Invalid("Name it with lowercase letters, digits, - or _, starting with a letter (at most 24).", "name");
    if (store.connectionNameTaken(name)) throw new Invalid(`A connection named ${name} exists.`, "name");
    return name;
  };

  const api = {
    /** A name a new connection may take, tidied; throws when it may not. */
    freeName,

    /** Saves a browser the user just paired; `key` is what its extension proves it holds. A name taken since pairing began gets a number. */
    addBrowser(name: string, label: string, key: string): string {
      let free = name;
      for (let n = 2; store.connectionNameTaken(free); n++) free = `${name.slice(0, 20)}-${n}`;
      const c = store.createConnection({
        name: free,
        url: `browser:${encodeURIComponent(label)}`,
        auth: "token",
        header: null,
        credentials: vault.seal(JSON.stringify({ token: key })),
        allowHost: null,
      });
      store.setConnection(c.id, { status: "ready" });
      return c.id;
    },

    /** A paired browser's key; null when it was removed. */
    browserKey(id: string): string | null {
      const c = store.connection(id);
      return c && kindOf(c.url) === "browser" ? (credentials(c).token ?? null) : null;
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

    /** Saves the row, then lists its tools; an OAuth connection waits for Authorize. */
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
        const c = store.createConnection({ name, url, auth: "token", header: null, credentials: vault.seal(JSON.stringify({ token: i.token })), allowHost });
        store.setMailScope(c.id, scope);
        return api.refresh(c.id);
      }
      if (kind === "calendar") {
        // The link is the credential: it is sealed, and the row keeps only its host.
        const link = new URL(url);
        const c = store.createConnection({ name, url: `${link.protocol}//${link.host}`, auth: "token", header: null, credentials: vault.seal(JSON.stringify({ token: link.href })), allowHost });
        return api.refresh(c.id);
      }
      if (i.auth === "token" && !i.token) throw new Invalid("Enter the token.");
      const header = headerFor(i);
      const c = store.createConnection({ name, url, auth: i.auth, header, credentials: i.auth === "token" ? vault.seal(JSON.stringify({ token: i.token })) : null, allowHost });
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
      device.cancel(id);
      const next: OAuthState = clientId ? { client: { client_id: clientId, ...(secret ? { client_secret: secret } : {}) }, clientStatic: true } : {};
      store.setConnection(id, { auth: "oauth", header: null, credentials: clientId ? vault.seal(JSON.stringify({ oauth: next })) : null, status: "needs_auth", error: null });
      return api.get(id);
    },

    remove: (id: string) => store.deleteConnection(id),

    /** Lets the connection reach its own host on a private or local address, and nothing else there; then lists its tools again. */
    async setAllowLocal(id: string, on: boolean): Promise<ConnectionSummary> {
      const c = need(id);
      if (kindOf(c.url) === "browser") throw new Invalid("A browser has no address to allow.");
      store.setConnection(id, { allowHost: on ? new URL(c.url).host.toLowerCase() : null });
      return api.refresh(id);
    },

    setToken(id: string, token: string) {
      const c = need(id);
      if (c.auth !== "token") throw new Invalid("This connection does not use a token.");
      if (kindOf(c.url) === "browser") throw new Invalid("Remove this browser and connect it again.");
      if (kindOf(c.url) === "calendar") throw new Invalid("Remove this calendar and add the new link.");
      store.setConnection(id, { credentials: vault.seal(JSON.stringify({ token })) });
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
        const needsAuth = e instanceof NeedsAuth;
        const msg = timedOut(signal) ? noAnswer(new URL(c.url).host, LIST_MS) : plainError(e, c.url);
        store.setConnection(id, { status: needsAuth ? "needs_auth" : "error", error: msg });
      }
      return api.get(id);
    },

    /** Where the browser goes, or the code to type while core asks for the tokens; null when the stored tokens already work. */
    async authorize(id: string, origin: string): Promise<AuthStart | null> {
      const c = need(id);
      if (c.auth !== "oauth") throw new Invalid("This connection does not use OAuth.");
      await guardFor(c)(c.url);
      device.cancel(id);
      const start = await port.authorize({ ...target(c), oauth: oauthStore(id) }, `${origin.replace(/\/+$/, "")}/api/connections/${id}/oauth/callback`);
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
      await port.finishAuthorize({ url: c.url, oauth: oauthStore(id) }, code);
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
