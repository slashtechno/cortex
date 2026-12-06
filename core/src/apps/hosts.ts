// App hostnames, derived from the address the browser uses for Cortex: <app>.localhost, <app>.<ip-dashed>.sslip.io, or the owner's URL pattern.
import { isIP } from "node:net";
import type { AppHostStatus, CortexAddress } from "@cortex/shared";
import { TAILNET_APP_PORT } from "../ports/tailnet.ts";

export const PATTERN_TOKEN = "{app}";
const SSLIP = /^([a-z0-9-]+)\.([a-z0-9-]+)\.sslip\.io$/;
const LOCALHOST = /^([a-z0-9-]+)\.localhost$/;

const bare = (host: string) => host.replace(/^\[|\]$/g, "").toLowerCase();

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
  if (!p) return null;
  const shown = isIP(p.host) === 6 ? `[${p.host}]` : p.host;
  return { url: `${proto}://${shown}${p.port ? `:${p.port}` : ""}`, proto, host: p.host, port: p.port, kind: kindOf(p.host) };
}

/** sslip.io's form of an address: dots or colons become dashes, so `::1` is `--1`. */
export const dashed = (ip: string) => bare(ip).replaceAll(isIP(bare(ip)) === 6 ? ":" : ".", "-");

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

/** The pattern's hostname after {app}., such as apps.example.com. */
const patternSuffix = (pattern: string) => new URL(pattern.replace(PATTERN_TOKEN, "app")).hostname.slice("app.".length);

/** The app a Host names, by any of the three forms; null when it names none. */
export function appNameOf(hostHeaderOrName: string, pattern: string | null): string | null {
  const host = parseHost(hostHeaderOrName)?.host;
  if (!host) return null;
  const m = host.match(LOCALHOST) ?? host.match(SSLIP);
  if (m) return m[1]!;
  if (pattern && !patternError(pattern)) {
    const suffix = patternSuffix(pattern);
    if (host.endsWith(`.${suffix}`)) {
      const label = host.slice(0, -suffix.length - 1);
      if (/^[a-z0-9-]+$/.test(label)) return label;
    }
  }
  return null;
}

/** Where an app opens from this Cortex address: localhost and addresses derive a name; a domain needs the pattern. */
export function appUrl(cortex: CortexAddress, name: string, pattern: string | null): string | null {
  const port = cortex.port ? `:${cortex.port}` : "";
  if (cortex.kind === "loopback") return `${cortex.proto}://${name}.localhost${port}`;
  if (cortex.kind === "ip") return `${cortex.proto}://${name}.${dashed(cortex.host)}.sslip.io${port}`;
  return pattern && !patternError(pattern) ? pattern.trim().replace(PATTERN_TOKEN, name).replace(/\/$/, "") : null;
}

/** The site a host belongs to, as the last two labels: errs toward "same site" where a public suffix has more labels. */
const siteOf = (host: string) => (isIP(bare(host)) ? bare(host) : bare(host).split(".").slice(-2).join("."));

export const sameSite = (a: string, b: string) => siteOf(a) === siteOf(b);

/** The Tailscale sidecar's name, and its tailnet IPv4 while Serve or Funnel forwards the app port. */
export type TailnetHosts = { cortex: string | null; ip: string | null };

/** An app on the tailnet: sslip.io to the sidecar's address, on its plain TCP app port. */
export const tailnetAppUrl = (ip: string, name: string) => `http://${name}.${dashed(ip)}.sslip.io:${TAILNET_APP_PORT}`;

/** Each hostname mode with its status from this address. */
export function hostModes(cortex: CortexAddress, pattern: string | null, tailnet: TailnetHosts = { cortex: null, ip: null }): AppHostStatus[] {
  const port = cortex.port ? `:${cortex.port}` : "";
  const valid = pattern && !patternError(pattern) ? pattern.trim() : null;
  const onTailnet = !!tailnet.cortex && cortex.host === tailnet.cortex;
  // Opened through Tailscale, Cortex has a name but its apps need no pattern.
  const named = cortex.kind === "name" && !onTailnet;
  return [
    {
      mode: "localhost",
      example: `${cortex.proto}://${PATTERN_TOKEN}.localhost${port}`,
      status: cortex.kind === "loopback" ? "active" : "available",
      detail: cortex.kind === "loopback" ? "Apps open on this device." : "When Cortex is opened at localhost.",
    },
    {
      mode: "sslip",
      example: cortex.kind === "ip" ? `${cortex.proto}://${PATTERN_TOKEN}.${dashed(cortex.host)}.sslip.io${port}` : `http://${PATTERN_TOKEN}.192-0-2-10.sslip.io${port}`,
      status: cortex.kind === "ip" ? "active" : "available",
      detail: cortex.kind === "ip" ? "Apps open on any device that reaches this address." : "When Cortex is opened by IP address.",
    },
    {
      mode: "pattern",
      example: valid,
      status: valid ? (named ? "active" : "available") : named ? "unavailable" : "available",
      detail: valid ? (named ? "Apps open through your proxy or tunnel." : "When Cortex is opened by domain name.") : named ? "Set an app URL pattern below to open apps here." : "Not set.",
    },
    {
      mode: "tailscale",
      example: tailnetAppUrl(tailnet.ip ?? "100.64.0.1", PATTERN_TOKEN),
      status: tailnet.ip ? (onTailnet ? "active" : "available") : "unavailable",
      detail: tailnet.ip ? (onTailnet ? "Apps open on your tailnet over plain HTTP." : "When Cortex is opened through Tailscale.") : "Needs Serve or Funnel on and the sidecar connected.",
    },
  ];
}
