// The link: a program on another of the user's devices, connected to core over a WebSocket opened with the user's own sign-in. What the messages ask for is the driver's.

export const LINK_PATH = "/api/link";
/** Raised when either side would misread the other; core tells an older program to update. */
export const LINK_VERSION = 4;
/** Core pings this often, so a program that hears nothing for twice as long knows the connection is dead. */
export const LINK_PING_MS = 20_000;

/** The largest message: a page's elements or picture can pass Bun's 16 MB default, which would close the connection. */
export const LINK_MAX_BYTES = 64 * 1024 ** 2;

/** The first message: the connection the program was given, or a name and a label to be given one. `boot` changes when the program restarts and forgets its work. */
export type LinkHello = { type: "hello"; version: number; boot: string } & ({ connection: string } | { name: string; label: string });

/** `unknown`: the user removed the connection. */
export type LinkRefusal = "unknown" | "outdated" | "refused";

export type LinkFromCore = { type: "ready"; connection: string } | { type: "refused"; why: LinkRefusal } | { type: "ping" } | { type: "request"; id: number; body: unknown };

export type LinkFromProgram = LinkHello | { type: "pong" } | { type: "reply"; id: number; result?: unknown; error?: string } | { type: "event"; body: unknown };
