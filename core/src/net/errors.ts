// A failed request as one plain sentence: "Can't connect to 127.0.0.1:9: the connection was refused." in place of a library's wrapped error chain.

type Chain = { message?: unknown; code?: unknown; url?: unknown; cause?: unknown; lastError?: unknown };

const SAID: Record<string, (host: string) => string> = {
  ECONNREFUSED: (h) => `Can't connect to ${h}: the connection was refused. Is the server running?`,
  ConnectionRefused: (h) => `Can't connect to ${h}: the connection was refused. Is the server running?`,
  ENOTFOUND: (h) => `Can't find ${h}. Check the address.`,
  EAI_AGAIN: (h) => `Can't look up ${h} right now. Check the network.`,
  ETIMEDOUT: (h) => `No answer from ${h}.`,
  ECONNRESET: (h) => `The connection to ${h} dropped.`,
  EHOSTUNREACH: (h) => `Can't reach ${h} from here.`,
  ENETUNREACH: (h) => `Can't reach ${h}: no network.`,
  DEPTH_ZERO_SELF_SIGNED_CERT: (h) => `${h}'s certificate is not trusted.`,
  CERT_HAS_EXPIRED: (h) => `${h}'s certificate has expired.`,
};

const hostOf = (url: unknown) => (typeof url === "string" && URL.canParse(url) ? new URL(url).host : null);

/** `where`: the address asked, when the error does not carry one. Errors without a known network code keep their own message. */
export function plainError(e: unknown, where?: string): string {
  let url: unknown = where;
  // A retry wrapper's last error, then each cause, until one names a network code.
  for (let x = e as Chain | undefined, depth = 0; x && typeof x === "object" && depth < 6; x = (x.lastError ?? x.cause) as Chain | undefined, depth++) {
    url = x.url ?? url;
    const say = typeof x.code === "string" ? SAID[x.code] : undefined;
    if (say) return say(hostOf(url) ?? (typeof url === "string" ? url : "the server"));
  }
  return e instanceof Error ? e.message : String(e);
}
