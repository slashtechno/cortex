// App hostnames, derived from the address the browser uses for Cortex: <app>.localhost, <app>.<ip-dashed>.sslip.io, or the owner's URL pattern.
import { isIP } from "node:net";
import type { CortexAddress } from "@cortex/shared";
import { TAILNET_APP_PORT } from "../ports/tailnet.ts";

export const PATTERN_TOKEN = "{app}";
const SSLIP = /^([a-z0-9-]+)\.([a-z0-9-]+)\.sslip\.io$/;
const LOCALHOST = /^([a-z0-9-]+)\.localhost$/;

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

/** sslip.io's form of an address: dots or colons become dashes, so `::1` is `--1`. */
export const dashed = (ip: string) => bare(ip).replaceAll(isIP(bare(ip)) === 6 ? ":" : ".", "-");

/** The address in an sslip.io label: the reverse of `dashed`. */
function undashed(label: string): string | null {
  const v4 = label.replaceAll("-", ".");
  if (isIP(v4) === 4) return v4;
  const v6 = label.replaceAll("-", ":");
  return isIP(v6) === 6 ? v6 : null;
}

/** Why a pattern cannot be used, or null. It must be an http(s) origin whose first label is exactly {app}. */
export function patternError(pattern: string, cortexHosts: string[] = []): string | null {
  const p = pattern.trim();
  if (p.split(PATTERN_TOKEN).length !== 2) return `The pattern needs ${PATTERN_TOKEN} exactly once, such as https://${PATTERN_TOKEN}.apps.example.com.`;
  const sample = p.replace(PATTERN_TOKEN, "app");
  if (!URL.canParse(sample)) return "The pattern is not a URL.";
  const u = new URL(sample);
  if (u.protocol !== "http:" && u.protocol !== "https:") return "The pattern must start with http:// or https://.";
  if ((u.pathname !== "/" && u.pathname !== "") || u.search || u.hash || u.username || u.password) return "The pattern is an origin only: no path, query or user.";
  if (!p.toLowerCase().startsWith(`${u.protocol}//${PATTERN_TOKEN}.`)) return `${PATTERN_TOKEN} must be the first part of the hostname.`;
  if (u.hostname.endsWith(".sslip.io") || u.hostname.endsWith(".localhost")) return "sslip.io and localhost names are derived already; the pattern is for your own domain.";
  if (isIP(bare(u.hostname))) return "The pattern needs a domain name, not an address.";
  const clash = cortexHosts.find((h) => appNameOf(h, p) !== null);
  if (clash) return `The pattern would also match ${clash}, where Cortex is served.`;
  return null;
}

/** A usable pattern as a URL with `app` for the name; null when there is none. */
const patternUrl = (pattern: string | null) => (pattern && !patternError(pattern) ? new URL(pattern.trim().replace(PATTERN_TOKEN, "app")) : null);

/** The app a Host names, by any of the three forms; null when it names none. */
export function appNameOf(hostHeaderOrName: string, pattern: string | null): string | null {
  const host = parseHost(hostHeaderOrName)?.host;
  if (!host) return null;
  const m = host.match(LOCALHOST) ?? host.match(SSLIP);
  if (m) return m[1]!;
  const suffix = patternUrl(pattern)?.hostname.slice("app".length);
  if (suffix && host.endsWith(suffix)) {
    const label = host.slice(0, -suffix.length);
    if (/^[a-z0-9-]+$/.test(label)) return label;
  }
  return null;
}

/** The Tailscale sidecar's name, and its tailnet IPv4 while Serve or Funnel forwards the app port. */
export type TailnetHosts = { cortex: string | null; ip: string | null };

/** What decides app hostnames besides the browser's address: the owner's pattern, the sidecar, and the names Cortex is served at. */
export type AppHosts = { pattern: string | null; tailnet?: TailnetHosts; cortexHosts?: string[] };

/**
 * Where an app opens from this Cortex address; null when nothing fits. Localhost and addresses derive a name, the sidecar's name
 * uses sslip.io for its tailnet address on the plain app port, and any other domain needs the pattern.
 */
export function appUrl(cortex: CortexAddress, name: string, o: AppHosts): string | null {
  if (cortex.kind === "loopback") return origin(cortex.proto, `${name}.localhost`, cortex.port);
  if (cortex.kind === "ip") return origin(cortex.proto, `${name}.${dashed(cortex.host)}.sslip.io`, cortex.port);
  if (o.tailnet?.ip && cortex.host === o.tailnet.cortex) return origin("http", `${name}.${dashed(o.tailnet.ip)}.sslip.io`, String(TAILNET_APP_PORT));
  return patternUrl(o.pattern) ? o.pattern!.trim().replace(PATTERN_TOKEN, name).replace(/\/$/, "") : null;
}

/**
 * Where Cortex is for an app's host, the reverse of `appUrl`: localhost, the address in an sslip.io name (the sidecar's address is Cortex's
 * tailnet name), or for a pattern host the first name in CORTEX_HOSTS on the pattern's protocol and port. Null when it cannot be told.
 */
export function cortexUrlOf(appHostHeader: string | undefined, proto: "http" | "https", o: AppHosts): string | null {
  const p = parseHost(appHostHeader);
  if (!p) return null;
  if (LOCALHOST.test(p.host)) return origin(proto, "localhost", p.port);
  const sslip = p.host.match(SSLIP);
  if (sslip) {
    const ip = undashed(sslip[2]!);
    if (ip && ip === o.tailnet?.ip && o.tailnet.cortex) return origin("https", o.tailnet.cortex, "");
    return ip && origin(proto, ip, p.port);
  }
  const at = appNameOf(p.host, o.pattern) === null ? null : patternUrl(o.pattern);
  const named = o.cortexHosts?.find((h) => kindOf(h) === "name");
  return at && named ? origin(at.protocol.slice(0, -1), named, at.port) : null;
}

/** The site a host belongs to, as the last two labels: errs toward "same site" where a public suffix has more labels. */
const siteOf = (host: string) => (isIP(bare(host)) ? bare(host) : bare(host).split(".").slice(-2).join("."));

export const sameSite = (a: string, b: string) => siteOf(a) === siteOf(b);
