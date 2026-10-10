// The server's VAPID identity for Web Push. App-only: it lives in data/, which the box does not mount.
import { dataPath } from "../config/paths.ts";
import { readIfExists, writeAtomic } from "../lib/atomicFile.ts";

export interface Vapid {
  privateJWK: JsonWebKey;
  /** Uncompressed P-256 point, base64url: the `applicationServerKey` a browser subscribes with. */
  publicKey: string;
}

let cached: Promise<Vapid> | undefined;

async function load(): Promise<Vapid> {
  const path = dataPath("vapid.json");
  const existing = await readIfExists(path, "utf-8");
  if (existing) return JSON.parse(existing) as Vapid;
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const vapid: Vapid = {
    privateJWK: await crypto.subtle.exportKey("jwk", pair.privateKey),
    publicKey: Buffer.from(await crypto.subtle.exportKey("raw", pair.publicKey)).toString("base64url"),
  };
  await writeAtomic(path, JSON.stringify(vapid), { mode: 0o600 });
  return vapid;
}

export const getVapid = (): Promise<Vapid> => (cached ??= load().catch((err) => ((cached = undefined), Promise.reject(err))));
