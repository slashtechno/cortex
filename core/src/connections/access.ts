// Turns a connection row into what the port needs to reach it: opened credentials, the OAuth store, the address guard and the target.
import type { Connection, Store } from "../store/index.ts";
import { kindOf, type ConnectionTarget, type OAuthState, type OAuthStore, type SignInTarget } from "../ports/connections.ts";
import type { Vault } from "../vault/index.ts";
import { allowingHost, type UrlGuard } from "../net/ssrf.ts";

/** `token`: a mail password or a calendar's link. `headers` and `oauth`: an MCP server's. */
type Credentials = { token?: string; headers?: Record<string, string>; oauth?: OAuthState };

export type Access = ReturnType<typeof createAccess>;

export function createAccess(o: { store: Store; vault: Vault; guard: UrlGuard }) {
  const { store, vault } = o;

  const credentials = (c: Connection): Credentials => (c.credentials ? JSON.parse(vault.open(c.credentials)) : {});
  const seal = (v: Credentials) => vault.seal(JSON.stringify(v));
  const oauthStore = (id: string): OAuthStore => ({
    load: () => {
      const c = store.connection(id);
      return c ? (credentials(c).oauth ?? {}) : {};
    },
    save: (oauth) => {
      const c = store.connection(id);
      if (c) store.setConnection(id, { credentials: seal({ ...credentials(c), oauth }) });
    },
  });

  const guardFor = (c: Pick<Connection, "allowHost">): UrlGuard => (c.allowHost ? allowingHost(c.allowHost, o.guard) : o.guard);
  /** The address the guard checks: the mail server's host and port, the calendar's link, or the MCP server's URL. */
  const probe = (url: string, secret?: string): string => {
    const kind = kindOf(url);
    if (kind === "calendar") return (secret ?? url).replace(/^webcal/i, "http");
    return kind === "mail" ? `https://${new URL(url).host}/` : url;
  };
  const check = (c: Connection) => guardFor(c)(probe(c.url, credentials(c).token));
  const local = (c: Connection) => (c.allowHost ? { allowHost: c.allowHost } : {});
  const mcpTarget = (c: Connection): SignInTarget => ({ url: c.url, headers: credentials(c).headers, oauth: oauthStore(c.id), ...local(c) });
  const target = (c: Connection): ConnectionTarget => {
    const kind = kindOf(c.url);
    if (kind === "mcp") return mcpTarget(c);
    return { url: c.url, secret: credentials(c).token ?? "", ...(kind === "mail" ? { mailboxes: c.mailboxes ?? [], addresses: c.addresses ?? [] } : {}), ...local(c) };
  };

  return { credentials, seal, oauthStore, guardFor, probe, check, target, mcpTarget };
}
