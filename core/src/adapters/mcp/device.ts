// OAuth device authorization (RFC 8628): a code the user types at the provider's page, then the token endpoint is asked until they have.
// It needs no callback address, so it works wherever Cortex is served from.
import type { DeviceFlow } from "../../ports/connections.ts";

type Client = { client_id: string; client_secret?: string };
const GRANT = "urn:ietf:params:oauth:grant-type:device_code";
const post = (fetchFn: typeof fetch, url: string, form: Record<string, string>) =>
  fetchFn(url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body: new URLSearchParams(form), signal: AbortSignal.timeout(20_000) });
/** The page the user is sent to; a server could name any scheme, so only https is kept. */
const httpsUrl = (v: unknown): string | undefined => (typeof v === "string" && URL.canParse(v) && new URL(v).protocol === "https:" ? v : undefined);
const said = (b: Record<string, unknown>, fallback: string) => String(b.error_description ?? b.error ?? fallback);

/** Null when the provider refuses to sign this client in by code; each names that differently, and the browser may still do. */
export async function startDevice(o: { endpoint: string; tokenEndpoint: string; client: Client; scope?: string; resource?: string; fetch: typeof fetch; now: number }): Promise<DeviceFlow | null> {
  const res = await post(o.fetch, o.endpoint, { client_id: o.client.client_id, ...(o.scope ? { scope: o.scope } : {}), ...(o.resource ? { resource: o.resource } : {}) });
  const b = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (b.error) return null;
  if (!res.ok || typeof b.device_code !== "string" || typeof b.user_code !== "string" || !httpsUrl(b.verification_uri))
    throw new Error(`The authorization server did not start a sign-in: ${said(b, `it answered ${res.status}`)}`);
  return {
    deviceCode: b.device_code,
    userCode: b.user_code,
    verificationUri: httpsUrl(b.verification_uri)!,
    ...(httpsUrl(b.verification_uri_complete) ? { verificationUriComplete: httpsUrl(b.verification_uri_complete)! } : {}),
    intervalSec: Number(b.interval) > 0 ? Number(b.interval) : 5,
    expiresAt: o.now + (Number(b.expires_in) > 0 ? Number(b.expires_in) : 900) * 1000,
    tokenEndpoint: o.tokenEndpoint,
    ...(o.resource ? { resource: o.resource } : {}),
  };
}

export type Poll = { tokens: Record<string, unknown> } | { wait: DeviceFlow };

/** One ask. `wait` is the flow to keep, slowed down when the server said so; a refusal or an expired code throws. */
export async function pollDevice(d: DeviceFlow, client: Client, fetchFn: typeof fetch): Promise<Poll> {
  const res = await post(fetchFn, d.tokenEndpoint, {
    grant_type: GRANT,
    device_code: d.deviceCode,
    client_id: client.client_id,
    ...(client.client_secret ? { client_secret: client.client_secret } : {}),
    ...(d.resource ? { resource: d.resource } : {}),
  }).catch(() => null);
  // A dropped connection or a server fault says nothing about the code: ask again until it expires.
  if (!res || res.status >= 500) return { wait: d };
  // GitHub answers 200 with the error in the body; RFC 8628 servers answer 400.
  const b = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (typeof b.access_token === "string") return { tokens: { token_type: "Bearer", ...b } };
  if (b.error === "authorization_pending") return { wait: d };
  if (b.error === "slow_down") return { wait: { ...d, intervalSec: Number(b.interval) > d.intervalSec ? Number(b.interval) : d.intervalSec + 5 } };
  if (b.error === "expired_token") throw new Error("The code expired before it was entered. Start again.");
  if (b.error === "access_denied") throw new Error("The sign-in was refused at the provider.");
  throw new Error(`The authorization server refused: ${said(b, `it answered ${res.status}`)}`);
}
