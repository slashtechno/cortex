// The sidecar's tailscaled over the socket volume it shares with core, and its serve config in a volume it mounts read-only as a directory.
import { mkdirSync, readFileSync } from "node:fs";
import { isIP } from "node:net";
import { join } from "node:path";
import writeFileAtomic from "write-file-atomic";
import type { TailscaleMode } from "@cortex/shared";

// The sidecar answers status at once when it runs; issuing a certificate takes up to a minute, given room to spare.
const STATUS_MS = 2000;
const CERT_MS = 180_000;
import { CertUnknown, TAILNET_APP_PORT, type Tailnet, type TailnetStatus } from "../../ports/tailnet.ts";

// containerboot replaces this with the node's MagicDNS name.
// biome-ignore lint/suspicious/noTemplateCurlyInString: tailscaled expands it in serve.json
const HOST = "${TS_CERT_DOMAIN}";

/** HTTPS on 443 to core's tailnet listener, and the app port forwarded to its ports-only listener; Funnel opens only 443. */
export function serveConfig(mode: TailscaleMode, target: string, appTarget: string) {
  if (mode === "off") return {};
  return {
    TCP: { "443": { HTTPS: true }, [String(TAILNET_APP_PORT)]: { TCPForward: appTarget } },
    Web: { [`${HOST}:443`]: { Handlers: { "/": { Proxy: target } } } },
    ...(mode === "funnel" ? { AllowFunnel: { [`${HOST}:443`]: true } } : {}),
  };
}

type LocalStatus = { BackendState?: string; AuthURL?: string; Self?: { DNSName?: string; TailscaleIPs?: string[] | null }; Health?: string[]; CertDomains?: string[] | null };

const LOGIN_ERROR = /last login error was: (.+)$/;

/** Maps the LocalAPI status to the sidecar's state; a failed login (a refused auth key) is in its health messages. */
export function statusFrom(s: LocalStatus): TailnetStatus {
  const dnsName = s.Self?.DNSName?.replace(/\.$/, "") || null;
  const authUrl = s.AuthURL || null;
  const https = (s.CertDomains?.length ?? 0) > 0;
  const ipv4 = s.Self?.TailscaleIPs?.find((ip) => isIP(ip) === 4) ?? null;
  switch (s.BackendState) {
    case "Running":
      return { status: "running", dnsName, authUrl: null, error: null, https, ipv4 };
    case "NeedsLogin":
    case "NeedsMachineAuth":
    case "NoState": {
      const refused = s.Health?.map((h) => LOGIN_ERROR.exec(h)?.[1]).find(Boolean);
      return { status: refused && !authUrl ? "key-refused" : "needs-key", dnsName: null, authUrl, error: refused && !authUrl ? refused : null, https: false, ipv4: null };
    }
    case "Starting":
      return { status: "starting", dnsName, authUrl, error: null, https, ipv4 };
    default:
      return { status: "error", dnsName, authUrl, error: s.Health?.[0] ?? `The sidecar is ${s.BackendState ?? "in an unknown state"}.`, https, ipv4 };
  }
}

/** `target`: core's listener for Cortex behind the sidecar (a URL); `appTarget`: its ports-only listener (`host:port`). */
export function tailscale(o: { socket: string; serveDir: string; target: string; appTarget: string }): Tailnet {
  const local = (path: string, ms: number) => fetch(`http://local-tailscaled.sock/localapi/v0/${path}`, { unix: o.socket, headers: { "sec-tailscale": "localapi" }, signal: AbortSignal.timeout(ms) });
  return {
    async status(): Promise<TailnetStatus> {
      let res: Response;
      try {
        res = await local("status?peers=false", STATUS_MS);
      } catch {
        return { status: "missing", dnsName: null, authUrl: null, error: null, https: false, ipv4: null };
      }
      if (!res.ok) return { status: "error", dnsName: null, authUrl: null, error: `The sidecar answered ${res.status}.`, https: false, ipv4: null };
      return statusFrom((await res.json()) as LocalStatus);
    },

    // The certificate alone; the key stays in the sidecar. Issuing one takes up to a minute.
    async cert(domain) {
      let res: Response;
      try {
        res = await local(`cert/${encodeURIComponent(domain)}?type=cert`, CERT_MS);
      } catch (e) {
        throw new CertUnknown(e instanceof Error ? e.message : String(e));
      }
      if (res.ok) return;
      const text = (await res.text()).trim();
      if (res.status === 403 || res.status === 404 || res.status === 405) throw new CertUnknown(text);
      throw new Error(text || `The sidecar answered ${res.status}.`);
    },

    // Whole-file replace, and only on change: the sidecar stops on a half-written file and reloads on every write.
    async serve(mode) {
      const path = join(o.serveDir, "serve.json");
      const next = `${JSON.stringify(serveConfig(mode, o.target, o.appTarget), null, 2)}\n`;
      try {
        if (readFileSync(path, "utf8") === next) return;
      } catch {}
      mkdirSync(o.serveDir, { recursive: true });
      await writeFileAtomic(path, next);
    },
  };
}
