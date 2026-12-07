// The Tailscale sidecar: its state as its local API reports it, its HTTPS certificate, and the serve config it reloads when the file changes.
import type { TailscaleMode } from "@cortex/shared";

/** `key-refused`: the last login failed, with the reason in `error`. `https`: the tailnet can issue certificates. `ipv4`: the sidecar's tailnet address. */
export type TailnetStatus = {
  status: "missing" | "needs-key" | "key-refused" | "starting" | "running" | "error";
  dnsName: string | null;
  authUrl: string | null;
  error: string | null;
  https: boolean;
  ipv4: string | null;
};

/** The sidecar's plain TCP port for ports in the box, tailnet only: `http://p<port>.<ip-dashed>.<the IP DNS domain>:8791`. */
export const TAILNET_APP_PORT = 8791;

/** The sidecar would not say whether the certificate exists, such as when its API refuses the call. */
export class CertUnknown extends Error {}

export interface Tailnet {
  status(): Promise<TailnetStatus>;
  /** Resolves once the HTTPS certificate for `domain` exists, getting it first if needed; CertUnknown when the sidecar cannot tell. */
  cert(domain: string): Promise<void>;
  /** Writes the serve config for a mode: Cortex on 443, and apps on a tailnet-only plain TCP port. The sidecar picks up the change. */
  serve(mode: TailscaleMode): Promise<void>;
}
