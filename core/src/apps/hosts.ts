// Where a port in the box opens, from the address the browser uses for Cortex: p<port>.localhost, p<port>.<ip-dashed>.sslip.io, or p<port> under CORTEX_URL's name.
// Core routes these names by the port in them (http/front.ts); the API only builds the links.
import { isIP } from "node:net";
import { IP_DNS, type CortexAddress } from "@cortex/shared";
import { TAILNET_APP_PORT } from "../ports/tailnet.ts";

export const PATTERN_TOKEN = "{app}";

const bare = (host: string) => host.replace(/^\[|\]$/g, "").toLowerCase();

const origin = (proto: string, host: string, port: string) => `${proto}://${isIP(host) === 6 ? `[${host}]` : host}${port ? `:${port}` : ""}`;

/** Splits a Host header into its hostname (IPv6 without brackets) and port; null when it is not a host. */
export function parseHost(header: string | undefined | null): { host: string; port: string } | null {
  if (!header || !URL.canParse(`http://${header}`)) return null;
  const u = new URL(`http://${header}`);
  return { host: bare(u.hostname), port: u.port };
}

export function kindOf(host: string): CortexAddress["kind"] {
  const h = bare(host);
  if (h === "localhost" || h === "::1" || (isIP(h) === 4 && h.startsWith("127."))) return "loopback";
  return isIP(h) ? "ip" : "name";
}

/** The address Cortex is reached at, from the Host header and the protocol a trusted proxy reported. */
export function cortexAddress(hostHeader: string, proto: "http" | "https"): CortexAddress | null {
  const p = parseHost(hostHeader);
  return p && { url: origin(proto, p.host, p.port), proto, host: p.host, port: p.port, kind: kindOf(p.host) };
}

/** An address as sslip.io reads it: dots or colons become dashes, so `::1` is `--1`. */
export const dashed = (ip: string) => bare(ip).replaceAll(isIP(bare(ip)) === 6 ? ":" : ".", "-");

/** The app pattern under a site address, `p<port>.<its host>`; null for an IP address, which has no names under it. */
export function patternFor(site: URL): string | null {
  return isIP(bare(site.hostname)) || (site.protocol !== "http:" && site.protocol !== "https:") ? null : `${site.protocol}//${PATTERN_TOKEN}.${site.host}`;
}

/** Whether a hostname is a port's under the pattern from CORTEX_URL. */
export function underPattern(hostHeader: string | undefined, pattern: string | null): boolean {
  const host = parseHost(hostHeader)?.host;
  if (!host || !pattern) return false;
  const suffix = new URL(pattern.replace(PATTERN_TOKEN, "app")).hostname.slice("app".length);
  return host.endsWith(suffix) && /^p[1-9]\d{0,4}$/.test(host.slice(0, -suffix.length));
}

/** The Tailscale sidecar's name, and its tailnet IPv4 while Serve or Funnel forwards the app port. */
export type TailnetHosts = { cortex: string | null; ip: string | null };

/** What decides the hostnames besides the browser's address: the pattern from CORTEX_URL and the sidecar. */
export type AppHosts = { pattern: string | null; tailnet?: TailnetHosts };

/** Whether a hostname is under sslip.io: a port's name, never Cortex's. */
export const underIpDns = (host: string) => bare(host).endsWith(`.${IP_DNS}`);

/**
 * Where a port opens from this Cortex address, as `p<port>` under a name; null when nothing fits. Localhost and addresses derive a name,
 * the sidecar's name uses sslip.io for its tailnet address on the plain app port, and any other domain needs the pattern.
 * `port` may be a placeholder, for showing the form.
 */
export function portUrl(cortex: CortexAddress, port: number | string, o: AppHosts): string | null {
  const label = `p${port}`;
  if (cortex.kind === "loopback") return origin(cortex.proto, `${label}.localhost`, cortex.port);
  if (cortex.kind === "ip") return origin(cortex.proto, `${label}.${dashed(cortex.host)}.${IP_DNS}`, cortex.port);
  if (o.tailnet?.ip && cortex.host === o.tailnet.cortex) return origin("http", `${label}.${dashed(o.tailnet.ip)}.${IP_DNS}`, String(TAILNET_APP_PORT));
  return o.pattern ? o.pattern.replace(PATTERN_TOKEN, label) : null;
}
