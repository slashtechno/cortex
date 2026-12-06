// The connections port: a service's tools, calling one, and the OAuth flow that authorizes it.
// An MCP server, a mail account and a calendar link are each an adapter, chosen by the address.
export type RemoteTool = { name: string; description: string; schema: Record<string, unknown>; readOnly: boolean; destructive: boolean; openWorld: boolean };

/** OAuth state kept sealed on the connection row: the registered client, tokens, and a flow in progress. */
export type OAuthState = { client?: Record<string, unknown>; tokens?: Record<string, unknown>; verifier?: string; state?: string; redirectUrl?: string };

export type OAuthStore = { load(): OAuthState; save(s: OAuthState): void };

/**
 * `allowHost`: the one private or local host the user let this connection reach.
 * `secret`: a mail password or a calendar link. `mailboxes`: the mail folders it may read and change.
 */
export type ConnectionTarget = { url: string; headers?: Record<string, string>; oauth?: OAuthStore; allowHost?: string; secret?: string; mailboxes?: string[] };

export type Mailbox = { path: string; all: boolean };

export type CallResult = { ok: boolean; output: string };

/** The server wants (new) authorization: the user must authorize the connection in Settings. */
export class NeedsAuth extends Error {}

export interface Connections {
  listTools(t: ConnectionTarget, signal?: AbortSignal): Promise<RemoteTool[]>;
  call(t: ConnectionTarget, tool: string, args: Record<string, unknown>, signal: AbortSignal): Promise<CallResult>;
  /** Starts OAuth for `redirectUrl`: the URL to send the browser to, or null when the stored tokens already work. */
  authorize(t: ConnectionTarget & { oauth: OAuthStore }, redirectUrl: string): Promise<string | null>;
  /** Exchanges the code the authorization server sent back. */
  finishAuthorize(t: ConnectionTarget & { oauth: OAuthStore }, code: string): Promise<void>;
  /** Mail only: every folder the account has, whatever the allowlist says, for choosing the allowlist. */
  mailboxes?(t: ConnectionTarget, signal?: AbortSignal): Promise<Mailbox[]>;
}

export type ConnectionKind = "mcp" | "mail" | "calendar";
export const kindOf = (url: string): ConnectionKind => (/^imaps?:/i.test(url) ? "mail" : /^webcals?:/i.test(url) ? "calendar" : "mcp");

/** One port over an adapter per kind. */
export function byKind(adapters: Record<ConnectionKind, Connections>): Connections {
  const of = (t: ConnectionTarget) => adapters[kindOf(t.url)];
  return {
    listTools: (t, signal) => of(t).listTools(t, signal),
    call: (t, tool, args, signal) => of(t).call(t, tool, args, signal),
    authorize: (t, redirectUrl) => of(t).authorize(t, redirectUrl),
    finishAuthorize: (t, code) => of(t).finishAuthorize(t, code),
    mailboxes: async (t, signal) => (await of(t).mailboxes?.(t, signal)) ?? [],
  };
}
