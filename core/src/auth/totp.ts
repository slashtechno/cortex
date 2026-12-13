// Two-factor sign-in: a TOTP secret sealed in the vault, pending until a first code confirms it, and single-use recovery codes stored hashed.
import { randomBytes } from "node:crypto";
import * as OTPAuth from "otpauth";
import { RECOVERY_CODES, type TotpSetup, type TotpState } from "@cortex/shared";
import type { Store } from "../store/index.ts";
import type { Vault } from "../vault/index.ts";

const ISSUER = "Cortex";

export type Totp = ReturnType<typeof createTotp>;

const totpOf = (secret: string) => new OTPAuth.TOTP({ issuer: ISSUER, label: "owner", secret: OTPAuth.Secret.fromBase32(secret) });

/** Recovery codes look like `3f9a1-c07be`; spaces, dashes and case do not matter when typed. */
const normalize = (code: string) => code.trim().toLowerCase().replace(/[\s-]/g, "");

// OWASP's argon2id minimum: a code is 40 random bits, so the default 64 MiB cost only multiplies the wait by eight hashes.
const CODE_HASH = { algorithm: "argon2id", memoryCost: 19_456, timeCost: 2 } as const;

/** Eight fresh codes, returned once, and their hashes for the store. */
async function newCodes(): Promise<{ codes: string[]; stored: string }> {
  const codes = Array.from({ length: RECOVERY_CODES }, () => {
    const hex = randomBytes(5).toString("hex");
    return `${hex.slice(0, 5)}-${hex.slice(5)}`;
  });
  // One at a time: each argon2 hash takes 64 MiB, and eight at once can push a small server into swap.
  const stored: string[] = [];
  for (const c of codes) stored.push(await Bun.password.hash(normalize(c), CODE_HASH));
  return { codes, stored: JSON.stringify(stored) };
}

/** The terminal's way back in: two-factor off, and Funnel down to Serve since it needs two-factor. Returns whether Funnel was on. */
export function twoFactorOff(store: Store): boolean {
  const funnel = store.home().tailscaleMode === "funnel";
  store.setHome({ totpSecret: null, totpOn: 0, recoveryCodes: "[]", ...(funnel ? { tailscaleMode: "serve" as const } : {}) });
  return funnel;
}

export function createTotp(o: { store: Store; vault: Vault; now?: () => number }) {
  const { store, vault } = o;
  const now = o.now ?? Date.now;
  const secret = () => {
    const s = store.home().totpSecret;
    return s ? vault.open(s) : null;
  };
  const matches = (s: string, code: string) => /^\d{6}$/.test(code.trim()) && totpOf(s).validate({ token: code.trim(), timestamp: now(), window: 1 }) !== null;
  const hashes = (): string[] => JSON.parse(store.home().recoveryCodes);

  return {
    state(): TotpState {
      const h = store.home();
      return { enabled: !!h.totpOn, recoveryLeft: h.totpOn ? hashes().length : 0 };
    },

    enabled: () => !!store.home().totpOn,

    /** A new pending secret. The caller has checked the password; an enabled one is never replaced here. */
    begin(): TotpSetup {
      if (store.home().totpOn) throw new Error("Two-factor is already on. Turn it off first to set up another app.");
      const s = new OTPAuth.Secret({ size: 20 }).base32;
      store.setHome({ totpSecret: vault.seal(s), totpOn: 0, recoveryCodes: "[]" });
      return { secret: s, uri: totpOf(s).toString() };
    },

    /** Turns two-factor on when the code matches the pending secret; returns the recovery codes, shown once. */
    async confirm(code: string): Promise<string[] | null> {
      const s = secret();
      if (!s || store.home().totpOn || !matches(s, code)) return null;
      const { codes, stored } = await newCodes();
      store.setHome({ totpOn: 1, recoveryCodes: stored });
      return codes;
    },

    /** A current code, or an unused recovery code, which is then spent. */
    async verify(code: string): Promise<boolean> {
      const s = secret();
      if (!s || !store.home().totpOn || !code) return false;
      if (matches(s, code)) return true;
      const typed = normalize(code);
      if (!/^[0-9a-f]{10}$/.test(typed)) return false;
      const list = hashes();
      for (let i = 0; i < list.length; i++) {
        if (await Bun.password.verify(typed, list[i]!)) {
          list.splice(i, 1);
          store.setHome({ recoveryCodes: JSON.stringify(list) });
          return true;
        }
      }
      return false;
    },

    /** Replaces every recovery code; the caller has checked the password and a code. */
    async renewCodes(): Promise<string[]> {
      if (!store.home().totpOn) throw new Error("Two-factor is off.");
      const { codes, stored } = await newCodes();
      store.setHome({ recoveryCodes: stored });
      return codes;
    },

    /** The caller has checked the password and a code. */
    disable() {
      store.setHome({ totpSecret: null, totpOn: 0, recoveryCodes: "[]" });
    },
  };
}
