// The connections port: a service's tools, calling one, and the OAuth flow that authorizes it.
// An MCP server, a mail account and a calendar link are each an adapter, chosen by the address.
import type { ConnectionKind } from "@cortex/shared";

export type RemoteTool = { name: string; description: string; schema: Record<string, unknown>; readOnly: boolean; destructive: boolean; openWorld: boolean };

/** A device sign-in in progress: the code the user types at the provider, and where and how often to ask for the tokens. `resource`: the server they are for (RFC 8707). */
export type DeviceFlow = {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  verificationUriComplete?: string;
  intervalSec: number;
  expiresAt: number;
  tokenEndpoint: string;
  resource?: string;
};

/**
 * OAuth state kept sealed on the connection row: the client, tokens, and a flow in progress.
 * `clientStatic`: the user entered the client, for a server that does not register apps itself; it is never replaced or dropped.
 */
export type OAuthState = { client?: Record<string, unknown>; clientStatic?: boolean; tokens?: Record<string, unknown>; verifier?: string; state?: string; redirectUrl?: string; device?: DeviceFlow };

/** How an authorization continues: the browser goes to `url`, or the user types `device.userCode` at its page while core asks for the tokens. */
export type AuthStart = { url: string } | { device: DeviceFlow };

export type OAuthStore = { load(): OAuthState; save(s: OAuthState): void };

/**
 * `allowHost`: the one private or local host the user let this connection reach.
 * `secret`: a mail password or a calendar link. `mailboxes`: the mail folders it may read and change.
 * `addresses`: patterns for recipients whose mail it may read and change in any folder.
 */
export type ConnectionTarget = { url: string; headers?: Record<string, string>; oauth?: OAuthStore; allowHost?: string; secret?: string; mailboxes?: string[]; addresses?: string[] };

/** An MCP server as the sign-in needs it. */
export type SignInTarget = ConnectionTarget & { oauth: OAuthStore };

export type Mailbox = { path: string; all: boolean };

/** `items`: the result as separate items with stable ids, when it is a list, for a watch to see each one once. */
export type CallResult = { ok: boolean; output: string; items?: { id: string; text: string }[] };

/** The server refused: the user must connect it again in Settings, and the message says with what. */
export class NeedsAuth extends Error {}

export interface Connections {
  listTools(t: ConnectionTarget, signal?: AbortSignal): Promise<RemoteTool[]>;
  call(t: ConnectionTarget, tool: string, args: Record<string, unknown>, signal: AbortSignal, timeoutMs?: number): Promise<CallResult>;
  /** Starts OAuth, with `redirectUrl` as the callback when the flow uses one. Null when the stored tokens already work. */
  authorize(t: SignInTarget, redirectUrl: string): Promise<AuthStart | null>;
  /** A device sign-in: asks for the tokens once. True when they are saved, false while the user has not finished; throws when refused or expired. */
  pollAuthorize?(t: SignInTarget): Promise<boolean>;
  /** Exchanges the code the authorization server sent back. */
  finishAuthorize(t: SignInTarget, code: string): Promise<void>;
  /** Mail only: every folder the account has, whatever the allowlist says, for choosing the allowlist. */
  mailboxes?(t: ConnectionTarget, signal?: AbortSignal): Promise<Mailbox[]>;
}

/** `browser`: the user's own, connected over the link; it has a tool of its own rather than a server that lists some. */
export const kindOf = (url: string): ConnectionKind => (/^browser:/i.test(url) ? "browser" : /^imaps?:/i.test(url) ? "mail" : /^webcals?:/i.test(url) ? "calendar" : "mcp");

/** A tool that asks before every call in both modes, like notes and skills: a mail connection's send. */
export const alwaysAsks = (url: string, tool: string) => kindOf(url) === "mail" && tool === "send";

// Nothing leaves the user's account or is lost. `move` is left to the reviewer, since it can put mail in Trash.
const OWN_MAIL = new Set(["draft", "deliver_to_self", "flag"]);
/** A change Auto makes without review: a draft, a message to the user's own Inbox, and read or star marks. */
export const runsInAuto = (url: string, tool: string) => kindOf(url) === "mail" && OWN_MAIL.has(tool);

/** One port over an adapter per kind. */
export function byKind(adapters: Record<Exclude<ConnectionKind, "browser">, Connections>): Connections {
  const of = (t: ConnectionTarget) => {
    const kind = kindOf(t.url);
    if (kind === "browser") throw new Error("A browser is not reached as a server.");
    return adapters[kind];
  };
  return {
    listTools: (t, signal) => of(t).listTools(t, signal),
    call: (t, tool, args, signal, ms) => of(t).call(t, tool, args, signal, ms),
    authorize: (t, redirectUrl) => of(t).authorize(t, redirectUrl),
    finishAuthorize: (t, code) => of(t).finishAuthorize(t, code),
    pollAuthorize: async (t) => (await of(t).pollAuthorize?.(t)) ?? false,
    mailboxes: async (t, signal) => (await of(t).mailboxes?.(t, signal)) ?? [],
  };
}
