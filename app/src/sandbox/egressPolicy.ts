import { loadConfig } from "../config/load.ts";

export const EGRESS_PROXY_PORT = 8105;

// Used when config has no [sandbox].egress_allowlist, so a stripped config does not deny everything.
const DEFAULT_ALLOWLIST = [
  "registry.npmjs.org",
  "pypi.org",
  "files.pythonhosted.org",
  "raw.githubusercontent.com",
  "github.com",
  "api.github.com",
  "objects.githubusercontent.com",
];

export async function currentAllowlist(): Promise<string[]> {
  const cfg = await loadConfig();
  return cfg.sandbox?.egress_allowlist ?? DEFAULT_ALLOWLIST;
}

export function normalizeHost(host: string): string {
  return host.toLowerCase().replace(/\.+$/, "");
}

export function isAllowlisted(host: string, allowlist: string[]): boolean {
  const h = normalizeHost(host);
  return allowlist.some((entry) => h === entry || h.endsWith(`.${entry}`));
}

export interface EgressDenial {
  host: string;
  port: number;
  kind: "connect" | "http";
  reason: string;
  ts: string;
}

// In-memory and capped: Settings shows recent denials, which need not survive a restart.
const MAX_DENIALS = 50;
const recentDenials: EgressDenial[] = [];

export function recordDenial(host: string, port: number, kind: EgressDenial["kind"], reason: string): void {
  recentDenials.push({ host, port, kind, reason, ts: new Date().toISOString() });
  if (recentDenials.length > MAX_DENIALS) recentDenials.shift();
}

export function getRecentDenials(): EgressDenial[] {
  return [...recentDenials].reverse(); // newest first
}
