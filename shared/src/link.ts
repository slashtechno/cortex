// The link: a program on another of the user's devices dials core over a WebSocket. Pairing, the mutual proof of the key and the message frames; what the messages ask for is the driver's.

export const LINK_PATH = "/api/link";
/** Raised when either side would misread the other; core tells an older program to update. */
export const LINK_VERSION = 1;
/** Core pings this often, so a program that hears nothing for twice as long knows the connection is dead. */
export const LINK_PING_MS = 20_000;

/** The largest message: a page's elements or picture can pass Bun's 16 MB default, which would close the connection. */
export const LINK_MAX_BYTES = 64 * 1024 ** 2;

/** A program's first message: pair with a one-time code, or prove it holds the key of an earlier pairing. `boot` changes when the program restarts and forgets its work. */
export type LinkHello = { type: "pair"; version: number; code: string; label: string } | { type: "hello"; version: number; connection: string; nonce: string; boot: string };

/** `unknown`: core has no such pairing, so the program must pair again. */
export type LinkRefusal = "unknown" | "expired" | "outdated" | "refused";

export type LinkFromCore =
  | { type: "paired"; connection: string; key: string }
  | { type: "challenge"; nonce: string; proof: string }
  | { type: "ready" }
  | { type: "refused"; why: LinkRefusal }
  | { type: "ping" }
  | { type: "request"; id: number; body: unknown };

export type LinkFromProgram = LinkHello | { type: "proof"; proof: string } | { type: "pong" } | { type: "reply"; id: number; result?: unknown; error?: string } | { type: "event"; body: unknown };

const base64url = (b: Uint8Array) =>
  btoa(String.fromCharCode(...b))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

/** 32 random bytes: a key, a pairing code or a nonce. */
export const linkSecret = () => base64url(crypto.getRandomValues(new Uint8Array(32)));

/** What `side` sends to show it holds the key: an HMAC over both nonces, so neither the key nor a reusable answer crosses the wire. */
export async function linkProof(key: string, side: "core" | "program", o: { connection: string; core: string; program: string }): Promise<string> {
  const text = new TextEncoder();
  const k = await crypto.subtle.importKey("raw", text.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return base64url(new Uint8Array(await crypto.subtle.sign("HMAC", k, text.encode(JSON.stringify([side, o.connection, o.core, o.program])))));
}
