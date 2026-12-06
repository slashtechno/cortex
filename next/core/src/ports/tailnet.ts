// The Tailscale sidecar: its state as its local API reports it, and the serve config it reloads when the file changes.
import type { TailscaleMode } from "@cortex/shared";

export type TailnetStatus = { status: "missing" | "needs-key" | "starting" | "running" | "error"; dnsName: string | null; authUrl: string | null; error: string | null };

export interface Tailnet {
  status(): Promise<TailnetStatus>;
  /** Writes the serve config for a mode; the sidecar picks up the change. */
  serve(mode: TailscaleMode): Promise<void>;
}
