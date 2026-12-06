// The sidecar's tailscaled over the socket volume it shares with core, and its serve config in a volume it mounts read-only as a directory.
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import writeFileAtomic from "write-file-atomic";
import type { TailscaleMode } from "@cortex/shared";
import type { Tailnet, TailnetStatus } from "../../ports/tailnet.ts";

// containerboot replaces this with the node's MagicDNS name.
// biome-ignore lint/suspicious/noTemplateCurlyInString: tailscaled expands it in serve.json
const HOST = "${TS_CERT_DOMAIN}";

/** HTTPS on 443 to the gateway's tailnet listener; Funnel also opens it to the internet. */
export function serveConfig(mode: TailscaleMode, target: string) {
  if (mode === "off") return {};
  return {
    TCP: { "443": { HTTPS: true } },
    Web: { [`${HOST}:443`]: { Handlers: { "/": { Proxy: target } } } },
    ...(mode === "funnel" ? { AllowFunnel: { [`${HOST}:443`]: true } } : {}),
  };
}

type LocalStatus = { BackendState?: string; AuthURL?: string; Self?: { DNSName?: string }; Health?: string[] };

export function tailscale(o: { socket: string; serveDir: string; target: string }): Tailnet {
  return {
    async status(): Promise<TailnetStatus> {
      let s: LocalStatus;
      try {
        const res = await fetch("http://local-tailscaled.sock/localapi/v0/status?peers=false", { unix: o.socket, headers: { "sec-tailscale": "localapi" }, signal: AbortSignal.timeout(2000) });
        if (!res.ok) return { status: "error", dnsName: null, authUrl: null, error: `The sidecar answered ${res.status}.` };
        s = (await res.json()) as LocalStatus;
      } catch {
        return { status: "missing", dnsName: null, authUrl: null, error: null };
      }
      const dnsName = s.Self?.DNSName?.replace(/\.$/, "") || null;
      const authUrl = s.AuthURL || null;
      switch (s.BackendState) {
        case "Running":
          return { status: "running", dnsName, authUrl: null, error: null };
        case "NeedsLogin":
        case "NeedsMachineAuth":
        case "NoState":
          return { status: "needs-key", dnsName: null, authUrl, error: null };
        case "Starting":
          return { status: "starting", dnsName, authUrl, error: null };
        default:
          return { status: "error", dnsName, authUrl, error: s.Health?.[0] ?? `The sidecar is ${s.BackendState ?? "in an unknown state"}.` };
      }
    },

    // Whole-file replace, and only on change: the sidecar stops on a half-written file and reloads on every write.
    async serve(mode) {
      const path = join(o.serveDir, "serve.json");
      const next = `${JSON.stringify(serveConfig(mode, o.target), null, 2)}\n`;
      try {
        if (readFileSync(path, "utf8") === next) return;
      } catch {}
      mkdirSync(o.serveDir, { recursive: true });
      await writeFileAtomic(path, next);
    },
  };
}
