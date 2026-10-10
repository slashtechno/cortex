// The apps node's MagicDNS name, asked of the sidecar's tailscaled over the socket volume shared with `app`.
const SOCKET = "/var/run/tailscale/tailscaled.sock";

let known: string | null = null;

// Null while the sidecar is absent or not logged in; only a found name is remembered.
export async function tailnetHost(socket = SOCKET): Promise<string | null> {
  if (known) return known;
  try {
    const res = await fetch("http://local-tailscaled.sock/localapi/v0/status?peers=false", { unix: socket, signal: AbortSignal.timeout(2000) });
    const name = ((await res.json()) as { Self?: { DNSName?: string } }).Self?.DNSName?.replace(/\.$/, "");
    return name ? (known = name) : null;
  } catch {
    return null;
  }
}

export const forgetTailnetHost = () => (known = null);
