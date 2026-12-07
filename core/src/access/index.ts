// How Cortex and the ports in its box are reached: the app URL pattern, where a port opens from the browser's address, and the Tailscale sidecar.
import type { AccessState, CortexAddress, TailscaleMode, TailscaleState } from "@cortex/shared";
import type { Store } from "../store/index.ts";
import { CertUnknown, type Tailnet, type TailnetStatus } from "../ports/tailnet.ts";
import { patternError, portUrl, type TailnetHosts } from "../apps/hosts.ts";

export type Access = ReturnType<typeof createAccess>;

export class AccessRefused extends Error {}

const STATUS_MS = 15_000;
const CERT_RETRY_MS = 60_000;
// How long after Serve comes up the first visit may wait on the certificate, when the sidecar cannot say.
const SLOW_MS = 120_000;

type Cert = { state: "pending" | "ready" | "unknown" | "failed"; error: string | null; at: number };

/** `defaultPattern`: the app URL pattern until the owner saves one. */
export function createAccess(o: { store: Store; tailnet: Tailnet; ipDns: string; now?: () => number; defaultPattern?: string }) {
  const { store, tailnet } = o;
  const now = o.now ?? Date.now;
  let last: TailnetStatus = { status: "missing", dnsName: null, authUrl: null, error: null, https: false, ipv4: null };
  let at = 0;
  // The sidecar restarts after a refused key, so the reason is kept until it runs or offers a sign-in.
  let refused: string | null = null;
  let servingSince = 0;
  const certs = new Map<string, Cert>();

  /** The sidecar's status, asked at most every 15 s unless `fresh`. */
  async function status(fresh = false): Promise<TailnetStatus> {
    if (fresh || now() - at > STATUS_MS) {
      const next = await tailnet.status();
      if (at && next.status === "running" && last.status !== "running") servingSince = now();
      if (next.status === "key-refused") refused = next.error;
      if (next.status === "running" || next.authUrl) refused = null;
      last = next;
      at = now();
    }
    return refused && last.status !== "running" && last.status !== "error" ? { ...last, status: "key-refused", error: refused } : last;
  }

  /** Asks the sidecar for the certificate once (again a minute after a failure), which also gets it issued early. */
  function cert(domain: string): Cert {
    const c = certs.get(domain);
    if (c && (c.state === "pending" || c.state === "ready" || now() - c.at < CERT_RETRY_MS)) return c;
    const pending: Cert = { state: "pending", error: null, at: now() };
    certs.set(domain, pending);
    tailnet.cert(domain).then(
      () => certs.set(domain, { state: "ready", error: null, at: now() }),
      (e) => certs.set(domain, { state: e instanceof CertUnknown ? "unknown" : "failed", error: e instanceof Error ? e.message : String(e), at: now() }),
    );
    return pending;
  }

  const tailscaleState = async (fresh = false): Promise<TailscaleState> => {
    const s = await status(fresh);
    const mode = store.home().tailscaleMode;
    const base = { mode, url: null, authUrl: s.authUrl, error: s.error, slowFirstVisit: false };
    if (s.status !== "running" || !s.dnsName) return { ...base, status: s.status };
    const url = `https://${s.dnsName}`;
    if (mode === "off") return { ...base, status: "running", url };
    if (!s.https) return { ...base, status: "error", url, error: "HTTPS certificates are off for this tailnet; turn them on in the Tailscale admin console." };
    const c = cert(s.dnsName);
    if (c.state === "pending") return { ...base, status: "certificate", url };
    if (c.state === "failed") return { ...base, status: "error", url, error: c.error };
    return { ...base, status: "running", url, slowFirstVisit: c.state === "unknown" && now() - servingSince < SLOW_MS };
  };

  const tailnetHost = (): string | null => (last.status === "running" ? last.dnsName : null);
  const tailnetHosts = (): TailnetHosts => ({ cortex: tailnetHost(), ip: store.home().tailscaleMode !== "off" && last.status === "running" ? last.ipv4 : null });

  return {
    pattern: (): string | null => store.home().appPattern ?? o.defaultPattern ?? null,

    /** The sidecar's MagicDNS name once it is up, which Cortex then answers to. */
    tailnetHost,

    /** The sidecar's name, and its tailnet IPv4 while Serve or Funnel forwards the app port to core. */
    tailnetHosts,

    /** Also asks for the certificate early, so the first visit does not wait on it. */
    async refresh() {
      await tailscaleState(true);
      return status();
    },

    async state(cortex: CortexAddress): Promise<AccessState> {
      const h = store.home();
      const pattern = h.appPattern ?? o.defaultPattern ?? null;
      const defaultPattern = o.defaultPattern ?? null;
      const tailscale = await tailscaleState(true);
      return {
        cortex,
        reduced: cortex.proto === "http" && cortex.kind !== "loopback",
        pattern: h.appPattern,
        defaultPattern,
        portUrl: portUrl(cortex, "<port>", { ipDns: o.ipDns, pattern, tailnet: tailnetHosts() }),
        tailscale,
        totp: !!h.totpOn,
      };
    },

    /** Null clears it. */
    setPattern(pattern: string | null) {
      const p = pattern?.trim() || null;
      if (p) {
        const err = patternError(p);
        if (err) throw new AccessRefused(err);
      }
      store.setHome({ appPattern: p });
      store.changed("access", "pattern");
    },

    /** Funnel puts the sign-in page on the internet, so it needs two-factor first. */
    async setTailscale(mode: TailscaleMode): Promise<TailscaleState> {
      if (mode === "funnel" && !store.home().totpOn) throw new AccessRefused("Turn on two-factor in Settings, Account before using Funnel: it puts the sign-in page on the internet.");
      await tailnet.serve(mode);
      if (mode !== "off" && store.home().tailscaleMode === "off") servingSince = now();
      store.setHome({ tailscaleMode: mode });
      store.changed("access", "tailscale");
      return tailscaleState(true);
    },

    /** Writes the stored mode's serve config, so a sidecar started later serves it. */
    async boot() {
      await tailnet.serve(store.home().tailscaleMode).catch((e) => console.warn(`core: tailscale serve config not written: ${e instanceof Error ? e.message : e}`));
      await status(true);
    },
  };
}
