// How Cortex and its apps are reached: the app URL pattern, the hostname modes from the browser's address, and the Tailscale sidecar.
import type { AccessState, CortexAddress, TailscaleMode, TailscaleState } from "@cortex/shared";
import type { Store } from "../store/index.ts";
import type { Tailnet, TailnetStatus } from "../ports/tailnet.ts";
import { hostModes, patternError, sameSite } from "../apps/hosts.ts";

export type Access = ReturnType<typeof createAccess>;

export class AccessRefused extends Error {}

const STATUS_MS = 15_000;

export function createAccess(o: { store: Store; tailnet: Tailnet; cortexHosts: () => string[] }) {
  const { store, tailnet } = o;
  let last: TailnetStatus = { status: "missing", dnsName: null, authUrl: null, error: null };
  let at = 0;

  /** The sidecar's status, asked at most every 15 s unless `fresh`. */
  async function status(fresh = false): Promise<TailnetStatus> {
    if (fresh || Date.now() - at > STATUS_MS) {
      last = await tailnet.status();
      at = Date.now();
    }
    return last;
  }

  const tailscaleState = async (fresh = false): Promise<TailscaleState> => {
    const s = await status(fresh);
    return { mode: store.home().tailscaleMode, status: s.status, url: s.status === "running" && s.dnsName ? `https://${s.dnsName}` : null, authUrl: s.authUrl, error: s.error };
  };

  return {
    pattern: (): string | null => store.home().appPattern,

    /** The sidecar's MagicDNS name once it is up, which Cortex then answers to. */
    tailnetHost: (): string | null => (last.status === "running" ? last.dnsName : null),

    refresh: () => status(true),

    async state(cortex: CortexAddress): Promise<AccessState> {
      const h = store.home();
      const pattern = h.appPattern;
      const patternHost = pattern && !patternError(pattern) ? new URL(pattern.replace("{app}", "app")).hostname : null;
      return {
        cortex,
        reduced: cortex.proto === "http" && cortex.kind !== "loopback",
        pattern,
        modes: hostModes(cortex, pattern),
        sameSite: !!patternHost && cortex.kind === "name" && sameSite(cortex.host, patternHost),
        tailscale: await tailscaleState(true),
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
