// How Cortex and its apps are reached: the app URL pattern, the hostname modes from the browser's address, and the two Tailscale sidecars.
import type { AccessState, CortexAddress, TailscaleMode, TailscaleState } from "@cortex/shared";
import type { Store } from "../store/index.ts";
import { CertUnknown, type Tailnet, type TailnetStatus } from "../ports/tailnet.ts";
import { hostModes, patternError, sameSite, type TailnetHosts } from "../apps/hosts.ts";

export type Access = ReturnType<typeof createAccess>;

export class AccessRefused extends Error {}

const STATUS_MS = 15_000;
const CERT_RETRY_MS = 60_000;
// How long after Serve comes up the first visit may wait on the certificate, when the sidecar cannot say.
const SLOW_MS = 120_000;
const MISSING: TailnetStatus = { status: "missing", dnsName: null, authUrl: null, error: null, https: false };

type Cert = { state: "pending" | "ready" | "unknown" | "failed"; error: string | null; at: number };

/** `appsTailnet`: the second sidecar, which serves each app on its own port of its own name, tailnet only. */
export function createAccess(o: { store: Store; tailnet: Tailnet; appsTailnet?: Tailnet; cortexHosts: () => string[]; now?: () => number }) {
  const { store, tailnet } = o;
  const now = o.now ?? Date.now;
  let last: TailnetStatus = MISSING;
  let appsLast: TailnetStatus = MISSING;
  let at = 0;
  // The sidecar restarts after a refused key, so the reason is kept until it runs or offers a sign-in.
  let refused: string | null = null;
  let servingSince = 0;
  const certs = new Map<string, Cert>();

  /** The sidecar's status, asked at most every 15 s unless `fresh`. */
  async function status(fresh = false): Promise<TailnetStatus> {
    if (fresh || now() - at > STATUS_MS) {
      const [next, apps] = await Promise.all([tailnet.status(), o.appsTailnet?.status() ?? MISSING]);
      if (at && next.status === "running" && last.status !== "running") servingSince = now();
      if (next.status === "key-refused") refused = next.error;
      if (next.status === "running" || next.authUrl) refused = null;
      last = next;
      appsLast = apps;
      at = now();
    }
    return refused && last.status !== "running" && last.status !== "error" ? { ...last, status: "key-refused", error: refused } : last;
  }

  /** Asks the sidecar for the certificate once (again a minute after a failure), which also gets it issued early. */
  function cert(t: Tailnet, domain: string): Cert {
    const c = certs.get(domain);
    if (c && (c.state === "pending" || c.state === "ready" || now() - c.at < CERT_RETRY_MS)) return c;
    const pending: Cert = { state: "pending", error: null, at: now() };
    certs.set(domain, pending);
    t.cert(domain).then(
      () => certs.set(domain, { state: "ready", error: null, at: now() }),
      (e) => certs.set(domain, { state: e instanceof CertUnknown ? "unknown" : "failed", error: e instanceof Error ? e.message : String(e), at: now() }),
    );
    return pending;
  }

  const serving = () => store.home().tailscaleMode !== "off";

  /** The apps sidecar while Serve or Funnel is on; its certificate is asked for early too. */
  const appsState = (): TailscaleState["apps"] => {
    const s = appsLast;
    const base = { url: null, authUrl: s.authUrl, error: s.error };
    if (s.status !== "running" || !s.dnsName) return { ...base, status: s.status };
    const url = `https://${s.dnsName}`;
    if (!serving()) return { ...base, status: "running", url };
    if (!s.https) return { ...base, status: "error", url, error: "HTTPS certificates are off for this tailnet; turn them on in the Tailscale admin console." };
    const c = cert(o.appsTailnet!, s.dnsName);
    if (c.state === "pending") return { ...base, status: "certificate", url };
    if (c.state === "failed") return { ...base, status: "error", url, error: c.error };
    return { ...base, status: "running", url };
  };

  const tailscaleState = async (fresh = false): Promise<TailscaleState> => {
    const s = await status(fresh);
    const mode = store.home().tailscaleMode;
    const base = { mode, url: null, authUrl: s.authUrl, error: s.error, slowFirstVisit: false, apps: appsState() };
    if (s.status !== "running" || !s.dnsName) return { ...base, status: s.status };
    const url = `https://${s.dnsName}`;
    if (mode === "off") return { ...base, status: "running", url };
    if (!s.https) return { ...base, status: "error", url, error: "HTTPS certificates are off for this tailnet; turn them on in the Tailscale admin console." };
    const c = cert(tailnet, s.dnsName);
    if (c.state === "pending") return { ...base, status: "certificate", url };
    if (c.state === "failed") return { ...base, status: "error", url, error: c.error };
    return { ...base, status: "running", url, slowFirstVisit: c.state === "unknown" && now() - servingSince < SLOW_MS };
  };

  const tailnetHost = (): string | null => (last.status === "running" ? last.dnsName : null);

  /** Both sidecars' names; the apps sidecar's only while it serves apps. */
  const tailnetHosts = (): TailnetHosts => ({ cortex: tailnetHost(), apps: serving() && appsLast.status === "running" ? appsLast.dnsName : null });

  /** Every app's port on the apps sidecar, stopped ones too so they answer with the stopped page; never Funnel. */
  const serveApps = async () => {
    if (!o.appsTailnet) return;
    const ports = store
      .apps()
      .map((j) => j.tsPort)
      .filter((p): p is number => p !== null)
      .sort((a, b) => a - b);
    await o.appsTailnet.serve(serving() ? "serve" : "off", ports);
  };

  return {
    pattern: (): string | null => store.home().appPattern,

    /** The sidecar's MagicDNS name once it is up, which Cortex then answers to. */
    tailnetHost,
    tailnetHosts,

    /** Also asks for the certificates early, so the first visit does not wait on them. */
    async refresh() {
      await tailscaleState(true);
      return status();
    },

    async state(cortex: CortexAddress): Promise<AccessState> {
      const h = store.home();
      const pattern = h.appPattern;
      const patternHost = pattern && !patternError(pattern) ? new URL(pattern.replace("{app}", "app")).hostname : null;
      const tailscale = await tailscaleState(true);
      return {
        cortex,
        reduced: cortex.proto === "http" && cortex.kind !== "loopback",
        pattern,
        modes: hostModes(cortex, pattern, tailnetHosts()),
        sameSite: !!patternHost && cortex.kind === "name" && sameSite(cortex.host, patternHost),
        tailscale,
        totp: !!h.totpOn,
      };
    },

    /** Null clears it. A pattern that would match a host Cortex is served at is refused. */
    setPattern(pattern: string | null) {
      const p = pattern?.trim() || null;
      if (p) {
        const err = patternError(p, o.cortexHosts());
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
      await serveApps();
      store.changed("access", "tailscale");
      return tailscaleState(true);
    },

    /** Rewrites the apps sidecar's config after an app is marked or deleted. */
    serveApps: () => serveApps().catch((e) => console.warn(`core: tailscale apps serve config not written: ${e instanceof Error ? e.message : e}`)),

    /** Writes the stored mode's serve configs, so a sidecar started later serves them. */
    async boot() {
      await tailnet.serve(store.home().tailscaleMode).catch((e) => console.warn(`core: tailscale serve config not written: ${e instanceof Error ? e.message : e}`));
      await serveApps().catch((e) => console.warn(`core: tailscale apps serve config not written: ${e instanceof Error ? e.message : e}`));
      await status(true);
    },
  };
}
