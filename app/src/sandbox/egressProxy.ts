// The sandbox's only route to the network. Runs inside `app` (dual-homed onto both the real
// bridge network and `cortex-sandbox-net` — see manager.ts), listening on a port reachable ONLY
// from the sandbox side. Every exec container gets `http_proxy`/`https_proxy` pointed at this
// (see execRpc/client.ts), and the sandbox network has no other route out at all.
//
// Built on a raw `node:net` TCP listener, NOT `node:http`/`Bun.serve` — confirmed against Bun 1.3.14
// that neither supports the server-side CONNECT method at all (Bun issues #18583, #16372: a
// registered 'connect' listener is simply never invoked, every CONNECT gets a hardcoded 400). Since
// HTTPS egress is entirely CONNECT-based, that gap silently failed closed on 100% of HTTPS traffic
// under the previous node:http-based version of this file — safe, but also not the "silent
// allowlisted read" tier-1 promises. This version parses the request line/headers itself off the
// raw socket instead of relying on any HTTP-framework CONNECT support.
//
// KNOWN LIMITATION, stated plainly rather than silently covered over: a CONNECT tunnel is opaque
// once opened — actually inspecting HTTPS *content* would require terminating TLS here (a private
// CA, minting a cert per SNI on the fly, and trusting that CA inside the sandbox), which is real
// MITM infrastructure not built in this pass. Concretely: a CONNECT to an allowlisted host tunnels
// through untouched; a CONNECT to anything else is a HARD DENY, not classifier-gated — the
// classifier judges content, and there is no content to judge inside an unopened tunnel, so
// treating a non-allowlisted destination as "probably fine unless it reads as abusive" would be
// judging on host+method alone, which isn't enough signal to open an opaque tunnel to an arbitrary
// host. Plain HTTP requests (rarer, but real) get full destination+body inspection through the same
// classifyEgress() the skill-send path uses, same as before.
import { createServer, connect as tcpConnect, type Socket } from "node:net";
import { classifyEgress } from "../permissions/tiers.ts";
import { resolvesToBlockedAddress } from "../net/ssrfGuard.ts";
import { loadConfig } from "../config/load.ts";

// Fallback only for a fresh install before config.toml's own [sandbox].egress_allowlist has ever
// been read (config.toml ships that section with this exact list — see load.ts) — kept here too
// so a config.toml stripped down to nothing still fails safe to something reasonable rather than
// an empty allowlist that hard-denies every sandbox network call.
const DEFAULT_ALLOWLIST = [
  "registry.npmjs.org",
  "pypi.org",
  "files.pythonhosted.org",
  "raw.githubusercontent.com",
  "github.com",
  "api.github.com",
  "objects.githubusercontent.com",
];

async function currentAllowlist(): Promise<string[]> {
  const cfg = await loadConfig();
  return cfg.sandbox?.egress_allowlist ?? DEFAULT_ALLOWLIST;
}

export interface EgressDenial {
  host: string;
  port: number;
  kind: "connect" | "http";
  reason: string;
  ts: string;
}

// In-memory only, capped, oldest dropped first — a denial log existing at all (previously: a
// denied CONNECT was a bare 403 into a shell with zero user-visible trace) matters far more than
// it surviving a restart. TEMP_REFACTOR_DUMP.md section 6.1's planned UI reads this via
// getRecentDenials(); recordDenial is the only writer.
const MAX_DENIALS = 50;
const recentDenials: EgressDenial[] = [];

function recordDenial(host: string, port: number, kind: EgressDenial["kind"], reason: string): void {
  recentDenials.push({ host, port, kind, reason, ts: new Date().toISOString() });
  if (recentDenials.length > MAX_DENIALS) recentDenials.shift();
}

export function getRecentDenials(): EgressDenial[] {
  return [...recentDenials].reverse(); // newest first
}

const MAX_HEADER_BYTES = 16_000;
const MAX_BODY_BYTES = 64_000;

function normalizeHost(host: string): string {
  return host.toLowerCase().replace(/\.+$/, "");
}

function isAllowlisted(host: string, allowlist: string[]): boolean {
  const h = normalizeHost(host);
  return allowlist.some((entry) => h === entry || h.endsWith(`.${entry}`));
}

// The classifier is a content judge, not an access-control boundary — it must never be the only
// thing standing between the sandbox and the app's own containers, the Docker host, or cloud
// metadata endpoints (169.254.169.254 being the canonical SSRF target). This check runs BEFORE
// the allowlist too, not just before classify(): an allowlist entry that later resolves to an
// internal address (DNS rebinding, or a misconfigured entry) must not get a free pass just for
// matching a hostname string. Shared with any in-process code fetching a model-supplied URL — see
// net/ssrfGuard.ts's module comment.

function writeStatus(socket: Socket, code: number, reason: string, body?: string) {
  const headers = body
    ? `HTTP/1.1 ${code} ${reason}\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`
    : `HTTP/1.1 ${code} ${reason}\r\nConnection: close\r\n\r\n`;
  socket.end(headers);
}

// Reads raw bytes off the socket until the header/body boundary (\r\n\r\n), bounded so a client
// that never sends one can't pin a socket open indefinitely. Returns the exact raw header bytes
// (unparsed, for relaying verbatim to the upstream) plus whatever body bytes arrived in the same
// reads, or null if the socket closed/overflowed before headers completed.
function readHeaderBlock(socket: Socket): Promise<{ header: Buffer; leftover: Buffer } | null> {
  return new Promise((resolve) => {
    let buf = Buffer.alloc(0);
    const onData = (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
      const idx = buf.indexOf("\r\n\r\n");
      if (idx !== -1) {
        cleanup();
        resolve({ header: buf.subarray(0, idx), leftover: buf.subarray(idx + 4) });
        return;
      }
      if (buf.length > MAX_HEADER_BYTES) {
        cleanup();
        resolve(null);
      }
    };
    const onEnd = () => {
      cleanup();
      resolve(null);
    };
    const cleanup = () => {
      socket.off("data", onData);
      socket.off("end", onEnd);
      socket.off("error", onEnd);
    };
    socket.on("data", onData);
    socket.on("end", onEnd);
    socket.on("error", onEnd);
  });
}

// Body bytes for classify()'s payload judgment only — not a general-purpose body parser. Content-
// Length (when present) bounds exactly how much more to read; chunked/unknown-length bodies get a
// short drain window instead of blocking indefinitely, same spirit as the previous readBody's
// stream-until-cap behavior.
function readBody(socket: Socket, initial: Buffer, contentLength: number | undefined): Promise<Buffer> {
  const target = contentLength !== undefined ? Math.min(contentLength, MAX_BODY_BYTES) : MAX_BODY_BYTES;
  if (initial.length >= target) return Promise.resolve(initial.subarray(0, target));
  return new Promise((resolve) => {
    let buf = initial;
    const finish = () => {
      socket.off("data", onData);
      clearTimeout(timer);
      resolve(buf.length > MAX_BODY_BYTES ? buf.subarray(0, MAX_BODY_BYTES) : buf);
    };
    const onData = (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
      if (buf.length >= target) finish();
    };
    socket.on("data", onData);
    const timer = setTimeout(finish, contentLength !== undefined ? 5000 : 200);
  });
}

function parseHeaderField(headerText: string, name: string): string | undefined {
  const match = new RegExp(`^${name}:\\s*(.+)$`, "im").exec(headerText);
  return match?.[1]?.trim();
}

async function relay(socket: Socket, host: string, port: number, prefix: Buffer) {
  const upstream = tcpConnect(port, host, () => {
    if (prefix.length) upstream.write(prefix);
    socket.pipe(upstream);
    upstream.pipe(socket);
  });
  upstream.on("error", () => socket.destroy());
  socket.on("error", () => upstream.destroy());
}

async function handleConnect(socket: Socket, target: string, leftover: Buffer) {
  // CONNECT's request-target must be a bare `host:port` (RFC 7231 §4.3.6) — no userinfo, no
  // bracketed IPv6 literal (not supported by this proxy). Reject anything else outright rather
  // than best-effort-parsing it, which is exactly the kind of leniency a bypass exploits.
  const match = /^([a-zA-Z0-9.-]+):(\d+)$/.exec(target);
  if (!match) return writeStatus(socket, 400, "Bad Request");

  const host = normalizeHost(match[1]);
  const port = Number(match[2]);

  if (await resolvesToBlockedAddress(host)) {
    recordDenial(host, port, "connect", "resolves to an internal address");
    return writeStatus(socket, 403, "Forbidden");
  }
  // Hard deny for anything not allowlisted — see the module header comment: an unopened tunnel
  // has no content for classifyEgress to judge, so there's no safe "classify and maybe allow" path
  // here the way there is for plain HTTP.
  if (!isAllowlisted(host, await currentAllowlist())) {
    recordDenial(host, port, "connect", "not on the sandbox egress allowlist");
    return writeStatus(socket, 403, "Forbidden");
  }

  const upstream = tcpConnect(port, host, () => {
    socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    if (leftover.length) upstream.write(leftover);
    socket.pipe(upstream);
    upstream.pipe(socket);
  });
  upstream.on("error", () => socket.destroy());
  socket.on("error", () => upstream.destroy());
}

async function handlePlainHttp(
  socket: Socket,
  headerBuf: Buffer,
  leftover: Buffer,
  method: string,
  requestTarget: string
) {
  // Plain-HTTP proxy requests MUST use the absolute-form request-target (RFC 7230 §5.3.2) — reject
  // anything else rather than falling back to the client-supplied Host header, which can name a
  // different host than the one the sandbox's `http_proxy` env var actually routes the request
  // to. Deriving the allowlist decision from anything other than the parsed absolute URL is
  // exactly the host/URL mismatch an allowlist bypass would exploit.
  if (!/^https?:\/\//i.test(requestTarget)) {
    return writeStatus(socket, 400, "Bad Request", "Proxy requires an absolute-form request target");
  }
  const url = new URL(requestTarget);
  const host = normalizeHost(url.hostname);
  const port = url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80;

  if (await resolvesToBlockedAddress(host)) {
    recordDenial(host, port, "http", "resolves to an internal address");
    return writeStatus(socket, 403, "Forbidden", "Blocked: destination resolves to an internal address");
  }

  const headerText = headerBuf.toString("utf8");
  const rawHeaderWithBoundary = Buffer.concat([headerBuf, Buffer.from("\r\n\r\n")]);

  if (isAllowlisted(host, await currentAllowlist())) {
    await relay(socket, host, port, Buffer.concat([rawHeaderWithBoundary, leftover]));
    return;
  }

  const contentLengthHeader = parseHeaderField(headerText, "content-length");
  const contentLength = contentLengthHeader ? Number(contentLengthHeader) : undefined;
  const body = await readBody(socket, leftover, contentLength);
  const result = await classifyEgress(`plain-http:${host}${url.pathname}${url.search}`, body.toString("utf8"));
  if (result.flagged) {
    recordDenial(host, port, "http", result.reason);
    return writeStatus(socket, 403, "Forbidden", `Blocked: ${result.reason}`);
  }
  await relay(socket, host, port, Buffer.concat([rawHeaderWithBoundary, body]));
}

export function startEgressProxy(port: number) {
  const server = createServer((socket) => {
    (async () => {
      const parsed = await readHeaderBlock(socket);
      if (!parsed) return; // socket closed or exceeded MAX_HEADER_BYTES before headers completed
      const requestLine = parsed.header.toString("utf8").split("\r\n")[0] ?? "";
      const [method, requestTarget] = requestLine.split(" ");
      if (!method || !requestTarget) return writeStatus(socket, 400, "Bad Request");

      if (method.toUpperCase() === "CONNECT") {
        await handleConnect(socket, requestTarget, parsed.leftover);
      } else {
        await handlePlainHttp(socket, parsed.header, parsed.leftover, method, requestTarget);
      }
    })().catch(() => socket.destroy());
  });
  server.listen(port);
  return server;
}
