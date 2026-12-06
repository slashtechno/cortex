// Passkeys: WebAuthn registration and discoverable sign-in, bound to the address (RP ID) the browser used, with one-use challenges kept in memory.
import { randomBytes } from "node:crypto";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import type { PasskeyChallenge, PasskeySummary } from "@cortex/shared";
import type { Store } from "../store/index.ts";

export type Passkeys = ReturnType<typeof createPasskeys>;

/** Where a ceremony happens: the RP ID is the hostname of the origin. */
export type PasskeySite = { rpId: string; origin: string };

const TTL_MS = 5 * 60 * 1000;
const MAX_CHALLENGES = 200;
// One owner, so one user handle: a second passkey on the same authenticator and address replaces the first there.
const USER_ID = new TextEncoder().encode("cortex-owner");

type Challenge = { challenge: string; purpose: "register" | "login"; site: PasskeySite; device: string | null; expires: number };

const BROWSERS: [RegExp, string][] = [
  [/Edg\//, "Edge"],
  [/Firefox\/|FxiOS/, "Firefox"],
  [/CriOS|Chrome\//, "Chrome"],
  [/Safari\//, "Safari"],
];
const SYSTEMS: [RegExp, string][] = [
  [/iPhone/, "iPhone"],
  [/iPad/, "iPad"],
  [/Android/, "Android"],
  [/CrOS/, "ChromeOS"],
  [/Mac OS X|Macintosh/, "Mac"],
  [/Windows/, "Windows"],
  [/Linux/, "Linux"],
];
const first = (ua: string, list: [RegExp, string][]) => list.find(([re]) => re.test(ua))?.[1];

/** A default label from the user agent, such as "Safari on Mac". */
export function deviceName(ua: string): string {
  const b = first(ua, BROWSERS);
  const s = first(ua, SYSTEMS);
  return b && s ? `${b} on ${s}` : (b ?? s ?? "Passkey");
}

export const passkeySummary = (p: { id: string; name: string; rpId: string; createdAt: number; lastUsedAt: number | null }): PasskeySummary => ({
  id: p.id,
  name: p.name,
  rpId: p.rpId,
  createdAt: p.createdAt,
  lastUsedAt: p.lastUsedAt,
});

export function createPasskeys(o: { store: Store; now?: () => number }) {
  const { store } = o;
  const now = o.now ?? Date.now;
  const challenges = new Map<string, Challenge>();

  function issue(c: Omit<Challenge, "expires">): string {
    for (const [id, x] of challenges) if (x.expires <= now()) challenges.delete(id);
    // Sign-in options need no session, so the oldest are dropped past the cap.
    while (challenges.size >= MAX_CHALLENGES) challenges.delete(challenges.keys().next().value!);
    const id = randomBytes(16).toString("base64url");
    challenges.set(id, { ...c, expires: now() + TTL_MS });
    return id;
  }

  /** The challenge, once: it is removed whether or not it matches. */
  function take(id: string, purpose: Challenge["purpose"], site: PasskeySite, device: string | null): Challenge | null {
    const c = challenges.get(id);
    challenges.delete(id);
    if (!c || c.expires <= now() || c.purpose !== purpose || c.site.rpId !== site.rpId || c.site.origin !== site.origin || c.device !== device) return null;
    return c;
  }

  return {
    /** The caller has checked the password, and a code when two-factor is on. */
    async registrationOptions(site: PasskeySite, device: string): Promise<PasskeyChallenge> {
      const options = await generateRegistrationOptions({
        rpName: "Cortex",
        rpID: site.rpId,
        userName: "cortex",
        userDisplayName: "Cortex",
        userID: USER_ID,
        attestationType: "none",
        excludeCredentials: store.passkeys(site.rpId).map((p) => ({ id: p.credentialId, transports: p.transports })),
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
      });
      return { id: issue({ challenge: options.challenge, purpose: "register", site, device }), options };
    },

    /** Stores the passkey when the browser's answer matches the challenge, address and origin; null otherwise. */
    async register(id: string, response: unknown, site: PasskeySite, device: string, name: string): Promise<PasskeySummary | null> {
      const c = take(id, "register", site, device);
      if (!c) return null;
      const r = await verifyRegistrationResponse({
        response: response as RegistrationResponseJSON,
        expectedChallenge: c.challenge,
        expectedOrigin: site.origin,
        expectedRPID: site.rpId,
        requireUserVerification: true,
      }).catch(() => null);
      if (!r?.verified) return null;
      const cred = r.registrationInfo.credential;
      if (store.passkeyByCredential(cred.id)) return null;
      const pk = { credentialId: cred.id, publicKey: cred.publicKey, counter: cred.counter, transports: cred.transports ?? [], name, rpId: site.rpId };
      const rowId = store.addPasskey(pk);
      return passkeySummary({ id: rowId, ...pk, createdAt: now(), lastUsedAt: null });
    },

    /** Discoverable: the browser offers whichever passkey it holds for this address. */
    async loginOptions(site: PasskeySite): Promise<PasskeyChallenge> {
      const options = await generateAuthenticationOptions({ rpID: site.rpId, allowCredentials: [], userVerification: "required" });
      return { id: issue({ challenge: options.challenge, purpose: "login", site, device: null }), options };
    },

    /** True when the answer is signed by a stored passkey made on this address and its counter moved forward; the counter is then saved. */
    async login(id: string, response: unknown, site: PasskeySite): Promise<boolean> {
      const c = take(id, "login", site, null);
      const credentialId = (response as { id?: unknown } | null)?.id;
      if (!c || typeof credentialId !== "string") return false;
      const pk = store.passkeyByCredential(credentialId);
      if (!pk || pk.rpId !== site.rpId) return false;
      // The library refuses a counter that did not grow while either side is non-zero.
      const r = await verifyAuthenticationResponse({
        response: response as AuthenticationResponseJSON,
        expectedChallenge: c.challenge,
        expectedOrigin: site.origin,
        expectedRPID: site.rpId,
        credential: { id: pk.credentialId, publicKey: pk.publicKey, counter: pk.counter, transports: pk.transports },
        requireUserVerification: true,
      }).catch(() => null);
      if (!r?.verified) return false;
      store.usePasskey(pk.id, r.authenticationInfo.newCounter);
      return true;
    },

    list: (): PasskeySummary[] => store.passkeys().map(passkeySummary),

    /** Whether a passkey exists for this address, so the sign-in page offers one. */
    any: (rpId: string) => store.passkeys(rpId).length > 0,
  };
}
