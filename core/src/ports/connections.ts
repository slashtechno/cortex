// The connections port: an MCP server's tools, calling one, and the OAuth flow that authorizes it.
export type RemoteTool = { name: string; description: string; schema: Record<string, unknown>; readOnly: boolean; destructive: boolean; openWorld: boolean };

/** OAuth state kept sealed on the connection row: the registered client, tokens, and a flow in progress. */
export type OAuthState = { client?: Record<string, unknown>; tokens?: Record<string, unknown>; verifier?: string; state?: string; redirectUrl?: string };

export type OAuthStore = { load(): OAuthState; save(s: OAuthState): void };

/** `allowHost`: the one private or local host the user let this connection reach. */
export type ConnectionTarget = { url: string; headers?: Record<string, string>; oauth?: OAuthStore; allowHost?: string };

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
}
