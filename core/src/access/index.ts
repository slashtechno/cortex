// How Cortex and the ports in its box are reached: where a port opens from the browser's address, and the Tailscale sidecar.
import type { AccessState, CortexAddress, TailscaleMode, TailscaleState } from "@cortex/shared";
import type { Store } from "../store/index.ts";
import type { Tailnet, TailnetStatus } from "../ports/tailnet.ts";
import { portUrl, type Site, type TailnetHosts } from "../apps/hosts.ts";

export type Access = ReturnType<typeof createAccess>;

export class AccessRefused extends Error {}

/** `sites`: CORTEX_URL's addresses with their apps templates. */
export function createAccess(o: { store: Store; tailnet: Tailnet; sites?: Site[] }) {
  const { store, tailnet } = o;
  let last: TailnetStatus = { status: "missing", dnsName: null, authUrl: null, error: null, https: false, ipv4: null };
  // The sidecar restarts after a refused key, so the reason is kept until it runs or offers a sign-in.
  let refused: string | null = null;

  /** The last status asked, with a refused key's reason kept. */
  const shown = (): TailnetStatus => (refused && last.status !== "running" && last.status !== "error" ? { ...last, status: "key-refused", error: refused } : last);

  /** Asks the sidecar for its status. */
  async function status(): Promise<TailnetStatus> {
    const next = await tailnet.status();
    if (next.status === "key-refused") refused = next.error;
    if (next.status === "running" || next.authUrl) refused = null;
    last = next;
    return shown();
  }

  const tailscaleState = async (): Promise<TailscaleState> => {
    const s = await status();
    const mode = store.home().tailscaleMode;
    const base = { mode, url: null, authUrl: s.authUrl, error: s.error };
    if (s.status !== "running" || !s.dnsName) return { ...base, status: s.status };
    const url = `https://${s.dnsName}`;
    if (mode === "off") return { ...base, status: "running", url };
    if (!s.https) return { ...base, status: "error", url, error: "HTTPS certificates are off for this tailnet; turn them on in the Tailscale admin console." };
    return { ...base, status: "running", url };
  };

  const tailnetHost = (): string | null => (last.status === "running" ? last.dnsName : null);
  const tailnetHosts = (): TailnetHosts => ({ cortex: tailnetHost(), ip: store.home().tailscaleMode !== "off" && last.status === "running" ? last.ipv4 : null });

  return {
    /** The sidecar's MagicDNS name once it is up, which Cortex then answers to. */
    tailnetHost,

    /** The sidecar's name, and its tailnet IPv4 while Serve or Funnel forwards the app port to core. */
    tailnetHosts,

    async refresh() {
      await tailscaleState();
      return shown();
    },

    async state(cortex: CortexAddress): Promise<AccessState> {
      const tailscale = await tailscaleState();
      return {
        cortex,
        reduced: cortex.proto === "http" && cortex.kind !== "loopback",
        portUrl: portUrl(cortex, "<port>", { sites: o.sites ?? [], tailnet: tailnetHosts() }),
        tailscale,
        totp: !!store.home().totpOn,
      };
    },

    /** Funnel puts the sign-in page on the internet, so it needs two-factor first. */
    async setTailscale(mode: TailscaleMode): Promise<TailscaleState> {
      if (mode === "funnel" && !store.home().totpOn) throw new AccessRefused("Turn on two-factor in Settings, Account before using Funnel: it puts the sign-in page on the internet.");
      await tailnet.serve(mode);
      store.setHome({ tailscaleMode: mode });
      store.changed("access", "tailscale");
      const state = await tailscaleState();
      // Asked for now, so the first visit does not wait on its issuing.
      if (state.status === "running" && mode !== "off" && last.dnsName)
        void tailnet.cert(last.dnsName).catch((e) => console.warn(`core: tailscale certificate not issued yet: ${e instanceof Error ? e.message : e}`));
      return state;
    },

    /** Writes the stored mode's serve config, so a sidecar started later serves it. */
    async boot() {
      await tailnet.serve(store.home().tailscaleMode).catch((e) => console.warn(`core: tailscale serve config not written: ${e instanceof Error ? e.message : e}`));
      await status();
    },
  };
}
