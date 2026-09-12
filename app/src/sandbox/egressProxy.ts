// The sandbox's only route to the network. Runs inside `app` (dual-homed onto both the real
// bridge network and `cortex-sandbox-net` — see manager.ts), listening on a port reachable ONLY
// from the sandbox side. Every exec container gets `http_proxy`/`https_proxy` pointed at this
// (see execRpc/client.ts), and the sandbox network has no other route out at all.
//
// KNOWN LIMITATION, stated plainly rather than silently covered over: HTTPS (CONNECT) traffic is
// tunneled opaquely once a destination clears the allowlist check — actually inspecting HTTPS
// *content* would require terminating TLS here (a private CA, minting a cert per SNI on the fly,
// and trusting that CA inside the sandbox), which is real MITM infrastructure not built in this
// pass. Concretely today: a CONNECT to an allowlisted host tunnels through untouched; a CONNECT to
// anything else is classified on host+method alone (no payload visibility) and blocked if flagged
// or unrecognized — never silently allowed just because we can't see inside it. Plain HTTP
// requests (rarer, but real — a lot of tooling still speaks it under a proxy) get full
// destination+body inspection through the same classifyEgress() the skill-send path uses.
import { createServer, request as httpRequest, type IncomingMessage } from "node:http";
import { connect as tlsConnectRaw, isIP } from "node:net";
import { lookup as dnsLookup } from "node:dns/promises";
import { classifyEgress } from "../permissions/tiers.ts";

// Config-driven in the real deploy (config.toml's [sandbox] egress_allowlist, not hardcoded) —
// this default list covers the "write a small full-stack app" use case's actual dependencies
// without prompting on every `npm install`.
const DEFAULT_ALLOWLIST = [
  "registry.npmjs.org",
  "pypi.org",
  "files.pythonhosted.org",
  "raw.githubusercontent.com",
  "github.com",
  "api.github.com",
  "objects.githubusercontent.com",
];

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
// matching a hostname string.
function ipInBlockedRange(ip: string): boolean {
  const version = isIP(ip);
  if (version === 4) {
    const [a, b] = ip.split(".").map(Number);
    if (a === 127) return true; // loopback
    if (a === 0) return true; // "this network"
    if (a === 10) return true; // RFC1918
    if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
    if (a === 192 && b === 168) return true; // RFC1918
    if (a === 169 && b === 254) return true; // link-local incl. cloud metadata
    return false;
  }
  if (version === 6) {
    const lower = ip.toLowerCase();
    if (lower === "::1") return true; // loopback
    if (lower.startsWith("fe80:") || lower.startsWith("fe8") || lower.startsWith("fe9") || lower.startsWith("fea") || lower.startsWith("feb"))
      return true; // link-local fe80::/10
    if (lower.startsWith("fc") || lower.startsWith("fd")) return true; // unique-local fc00::/7
    // ::ffff:a.b.c.d IPv4-mapped — check the embedded IPv4 too.
    const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return ipInBlockedRange(mapped[1]);
    return false;
  }
  return true; // not a parseable IP at all — fail closed rather than let something unrecognized through
}

async function resolvesToBlockedAddress(host: string): Promise<boolean> {
  if (isIP(host)) return ipInBlockedRange(host);
  try {
    const records = await dnsLookup(host, { all: true });
    return records.some((r) => ipInBlockedRange(r.address));
  } catch {
    return true; // DNS failure — fail closed, same reasoning as classify()'s own failure mode
  }
}

async function readBody(req: IncomingMessage, limitBytes = 64_000): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limitBytes) break; // classify() only needs enough to judge intent, not the whole payload
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export function startEgressProxy(port: number, allowlist: string[] = DEFAULT_ALLOWLIST) {
  const server = createServer(async (req, res) => {
    // HTTP proxy requests MUST use the absolute-form request-target (RFC 7230 §5.3.2) — reject
    // anything else rather than falling back to the client-supplied Host header, which can name a
    // different host than the one the sandbox's `http_proxy` env var actually routes the request
    // to. Deriving the allowlist decision from anything other than the parsed absolute URL is
    // exactly the host/URL mismatch an allowlist bypass would exploit.
    if (!req.url || !/^https?:\/\//i.test(req.url)) {
      res.writeHead(400, { "Content-Type": "text/plain" }).end("Proxy requires an absolute-form request target");
      return;
    }
    const target = new URL(req.url);
    const host = normalizeHost(target.hostname);

    if (await resolvesToBlockedAddress(host)) {
      res.writeHead(403, { "Content-Type": "text/plain" }).end("Blocked: destination resolves to an internal address");
      return;
    }

    if (isAllowlisted(host, allowlist)) {
      const proxied = httpRequest(req.url!, { method: req.method, headers: req.headers }, (upstream) => {
        res.writeHead(upstream.statusCode ?? 502, upstream.headers);
        upstream.pipe(res);
      });
      req.pipe(proxied);
      return;
    }

    const body = await readBody(req);
    const result = await classifyEgress(`plain-http:${host}${req.url ?? ""}`, body);
    if (result.flagged) {
      res.writeHead(403, { "Content-Type": "text/plain" }).end(`Blocked: ${result.reason}`);
      return;
    }
    const proxied = httpRequest(req.url!, { method: req.method, headers: req.headers }, (upstream) => {
      res.writeHead(upstream.statusCode ?? 502, upstream.headers);
      upstream.pipe(res);
    });
    proxied.end(body);
  });

  // HTTPS goes through CONNECT — the proxy never sees inside the tunnel once opened (see the
  // header comment's limitation note). An allowlisted host tunnels straight through; anything
  // else is judged on host+method alone, which is all that's visible at this layer.
  server.on("connect", async (req, clientSocket, head) => {
    // CONNECT's request-target must be a bare `host:port` (RFC 7231 §4.3.6) — no userinfo, no
    // bracketed IPv6 literal (not supported by this proxy). Reject anything else outright rather
    // than best-effort-parsing it, which is exactly the kind of leniency a bypass exploits.
    const match = /^([a-zA-Z0-9.-]+):(\d+)$/.exec(req.url ?? "");
    if (!match) {
      clientSocket.end("HTTP/1.1 400 Bad Request\r\n\r\n");
      return;
    }
    const host = normalizeHost(match[1]);
    const targetPort = Number(match[2]);

    if (await resolvesToBlockedAddress(host)) {
      clientSocket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
      return;
    }

    let allowed = isAllowlisted(host, allowlist);
    if (!allowed) {
      const result = await classifyEgress(`https-connect:${host}`, `CONNECT ${req.url}`);
      allowed = !result.flagged;
    }
    if (!allowed) {
      clientSocket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
      return;
    }

    const serverSocket = tlsConnectRaw(targetPort, host, () => {
      clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      serverSocket.write(head);
      serverSocket.pipe(clientSocket);
      clientSocket.pipe(serverSocket);
    });
    serverSocket.on("error", () => clientSocket.end());
    clientSocket.on("error", () => serverSocket.end());
  });

  server.listen(port);
  return server;
}
