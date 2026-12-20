// Where a port in the box opens, from the address the browser uses for Cortex: p<port>.localhost, p<port>.<ip-dashed>.sslip.io, or the apps template.
// Core routes these names by the port in them (http/front.ts) and maps each back to the Cortex it belongs to (the app gate's sign-in).
import { isIP } from "node:net";
import { IP_DNS, type CortexAddress } from "@cortex/shared";
import { TAILNET_APP_PORT } from "../ports/tailnet.ts";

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

/** The address Cortex is reached at, from the Host header and the protocol the browser used. */
export function cortexAddress(hostHeader: string, proto: "http" | "https"): CortexAddress | null {
  const p = parseHost(hostHeader);
  return p && { url: origin(proto, p.host, p.port), proto, host: p.host, port: p.port, kind: kindOf(p.host) };
}

/** An address as sslip.io reads it: dots or colons become dashes, so `::1` is `--1`. */
export const dashed = (ip: string) => bare(ip).replaceAll(isIP(bare(ip)) === 6 ? ":" : ".", "-");

const undashed = (name: string) => (name.includes("--") || name.split("-").length !== 4 ? name.replaceAll("-", ":") : name.replaceAll("-", "."));

/** Whether a hostname is under sslip.io: a port's name, never Cortex's. */
export const underIpDns = (host: string) => bare(host).endsWith(`.${IP_DNS}`);

/** Where apps open under a domain: `{port}` inside the first label, such as `https://p{port}.cortex.example.com` or `https://p{port}-cortex.example.com`. */
export type AppsTemplate = { proto: "http" | "https"; head: string; tail: string; domain: string; port: string };

const MARK = "portmark0";

/** Reads an apps template; null when it is not an http(s) URL with `{port}` in its first label and a name after it. */
export function readTemplate(text: string): AppsTemplate | null {
  if (text.split("{port}").length !== 2) return null;
  const raw = text.replace("{port}", MARK);
  if (!URL.canParse(raw)) return null;
  const u = new URL(raw);
  if ((u.protocol !== "http:" && u.protocol !== "https:") || u.pathname !== "/" || u.search || u.hash || u.username) return null;
  const [first, ...rest] = u.hostname.split(".");
  if (!first?.includes(MARK) || !rest.length || isIP(bare(u.hostname))) return null;
  const [head, tail] = first.split(MARK) as [string, string];
  return { proto: u.protocol === "https:" ? "https" : "http", head, tail, domain: rest.join("."), port: u.port };
}

/** The default template under a site address, `p{port}.<its host>`; null for an IP address, which has no names under it. */
export function templateFor(site: URL): AppsTemplate | null {
  return isIP(bare(site.hostname)) || (site.protocol !== "http:" && site.protocol !== "https:") ? null : readTemplate(`${site.protocol}//p{port}.${site.host}`);
}

export const showTemplate = (t: AppsTemplate, port: number | string) => origin(t.proto, `${t.head}${port}${t.tail}.${t.domain}`, t.port);

/** The port a Host header names under the template; null when it is not one of its names. */
export function templatePort(hostHeader: string | undefined | null, t: AppsTemplate | null): number | null {
  const p = parseHost(hostHeader);
  if (!p || !t || p.port !== t.port || !p.host.endsWith(`.${t.domain}`)) return null;
  const first = p.host.slice(0, -t.domain.length - 1);
  if (first.includes(".") || !first.startsWith(t.head) || !first.endsWith(t.tail) || first.length <= t.head.length + t.tail.length) return null;
  const digits = first.slice(t.head.length, first.length - t.tail.length);
  return /^[1-9]\d{0,4}$/.test(digits) && Number(digits) <= 65535 ? Number(digits) : null;
}

/** The Tailscale sidecar's name, and its tailnet IPv4 while Serve or Funnel forwards the app port. */
export type TailnetHosts = { cortex: string | null; ip: string | null };

/** An address Cortex is served at (CORTEX_URL), with the template its apps open under. */
export type Site = { url: URL; apps: AppsTemplate | null };

/** What decides the hostnames besides the browser's address: the sites with their apps templates, and the sidecar. */
export type AppHosts = { sites: Site[]; tailnet?: TailnetHosts };

/** Pairs each site with its template: one of `templates` under its name (the same domain, or its parent), else `p{port}.<its host>`. */
export function sitesOf(urls: URL[], templates: AppsTemplate[]): Site[] {
  const under = (t: AppsTemplate, u: URL) => u.hostname === t.domain || u.hostname.endsWith(`.${t.domain}`);
  return urls.map((url) => ({ url, apps: templates.find((t) => under(t, url)) ?? templateFor(url) }));
}

const PORT_NAME = /^p([1-9]\d{0,4})\.(.+)$/;

/** A port's name: its port, the Cortex origin it belongs to, and the protocol the browser uses for it; null when the name is no port's. */
export type AppAt = { port: number; cortex: string; proto: "http" | "https" };

/** Where a port's own name points. `proto`: the protocol a derived name (localhost, sslip.io) was reached over; a template has its own. */
export function appAt(hostHeader: string | undefined | null, o: AppHosts, proto: "http" | "https" = "http"): AppAt | null {
  const p = parseHost(hostHeader);
  if (!p) return null;
  for (const s of o.sites) {
    const port = templatePort(hostHeader, s.apps);
    if (port) return { port, cortex: s.url.origin, proto: s.apps!.proto };
  }
  const m = PORT_NAME.exec(p.host);
  const port = m && Number(m[1]) <= 65535 ? Number(m[1]) : null;
  if (!port) return null;
  if (m![2] === "localhost") return { port, cortex: origin(proto, "localhost", p.port), proto };
  if (!underIpDns(p.host)) return null;
  const label = m![2]!.slice(0, -IP_DNS.length - 1);
  if (!/^[0-9a-f-]+$/.test(label)) return null;
  const ip = undashed(label);
  if (!isIP(ip)) return null;
  // The sidecar's app port belongs to Cortex at its HTTPS name.
  if (o.tailnet?.cortex && ip === o.tailnet.ip && p.port === String(TAILNET_APP_PORT)) return { port, cortex: `https://${o.tailnet.cortex}`, proto: "http" };
  return { port, cortex: origin(proto, ip, p.port), proto };
}

/**
 * Where a port opens from this Cortex address; null when nothing fits. Localhost and addresses derive a name under them,
 * the sidecar's name uses sslip.io for its tailnet address on the app port, and a site uses its template.
 * `port` may be a placeholder, for showing the form.
 */
export function portUrl(cortex: CortexAddress, port: number | string, o: AppHosts): string | null {
  const label = `p${port}`;
  if (cortex.kind === "loopback") return origin(cortex.proto, `${label}.localhost`, cortex.port);
  if (cortex.kind === "ip") return origin(cortex.proto, `${label}.${dashed(cortex.host)}.${IP_DNS}`, cortex.port);
  if (o.tailnet?.ip && cortex.host === o.tailnet.cortex) return origin("http", `${label}.${dashed(o.tailnet.ip)}.${IP_DNS}`, String(TAILNET_APP_PORT));
  const site = o.sites.find((s) => s.url.origin === new URL(cortex.url).origin);
  return site?.apps ? showTemplate(site.apps, port) : null;
}
