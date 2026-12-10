// Turns a connection row into what the port needs to reach it: opened credentials, the OAuth store, the address guard and the target.
import type { Connection, Store } from "../store/index.ts";
import { kindOf, type ConnectionTarget, type OAuthState, type OAuthStore } from "../ports/connections.ts";
import type { Vault } from "../vault/index.ts";
import { allowingHost, type UrlGuard } from "../net/ssrf.ts";
import { TOKEN_HEADER } from "@cortex/shared";

export type Access = ReturnType<typeof createAccess>;

export function createAccess(o: { store: Store; vault: Vault; guard: UrlGuard }) {
  const { store, vault } = o;

  const credentials = (c: Connection): { token?: string; oauth?: OAuthState } => (c.credentials ? JSON.parse(vault.open(c.credentials)) : {});
  const oauthStore = (id: string): OAuthStore => ({
    load: () => {
      const c = store.connection(id);
      return c ? (credentials(c).oauth ?? {}) : {};
    },
    save: (s) => store.setConnection(id, { credentials: vault.seal(JSON.stringify({ oauth: s })) }),
  });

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
    const header = c.header || TOKEN_HEADER;
    return { url: c.url, headers: { [header]: header.toLowerCase() === "authorization" ? `Bearer ${token}` : token }, ...local };
  };

  return { credentials, oauthStore, guardFor, probe, check, target };
}
