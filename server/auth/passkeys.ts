import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  type VerifiedRegistrationResponse,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import { db } from "../db.ts";
import { getUser, type User } from "./users.ts";

type Passkey = {
  id: string;
  user_id: string;
  name: string;
  public_key: Uint8Array<ArrayBuffer>;
  counter: number;
};
export type RegistrationReply = Parameters<typeof verifyRegistrationResponse>[0]["response"];
type SignInReply = Parameters<typeof verifyAuthenticationResponse>[0]["response"];

export const listPasskeys = (userId: string) =>
  db
    .prepare("SELECT id, name, created_at FROM passkeys WHERE user_id = ? ORDER BY created_at")
    .all(userId) as {
    id: string;
    name: string;
    created_at: number;
  }[];

export const deletePasskey = (userId: string, id: string) =>
  db.prepare("DELETE FROM passkeys WHERE user_id = ? AND id = ?").run(userId, id);

export const deletePasskeys = (userId: string) =>
  db.prepare("DELETE FROM passkeys WHERE user_id = ?").run(userId);

// The browser signs a challenge we made up, which stops an old answer from being used again.
// They are kept in memory: one lost in a restart means pressing the button again.
const challenges = new Map<string, number>();
const fiveMinutes = 5 * 60 * 1000;

function remember(challenge: string) {
  for (const [old, until] of challenges) if (until < Date.now()) challenges.delete(old);
  challenges.set(challenge, Date.now() + fiveMinutes);
}

function spend(challenge: string) {
  const until = challenges.get(challenge) ?? 0;
  challenges.delete(challenge);
  return until > Date.now();
}

/** A passkey belongs to one address, so both come from the address the user has open. */
const place = (origin: string) => ({ expectedOrigin: origin, expectedRPID: new URL(origin).hostname });

export async function startRegistering(user: User, origin: string) {
  const options = await generateRegistrationOptions({
    rpName: "Cortex",
    rpID: new URL(origin).hostname,
    userName: user.name,
    userID: new TextEncoder().encode(user.id),
    excludeCredentials: listPasskeys(user.id).map(({ id }) => ({ id })),
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
  });
  remember(options.challenge);
  return options;
}

export async function finishRegistering(
  user: User,
  origin: string,
  name: string,
  response: RegistrationReply,
) {
  const result: VerifiedRegistrationResponse = await verifyRegistrationResponse({
    response,
    expectedChallenge: spend,
    ...place(origin),
  });
  if (!result.verified) throw new Error("The passkey could not be checked");
  const { id, publicKey, counter } = result.registrationInfo.credential;
  db.prepare(
    "INSERT INTO passkeys (id, user_id, name, public_key, counter, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  ).run(id, user.id, name, publicKey, counter, Date.now());
}

export async function startSignIn(origin: string) {
  const options = await generateAuthenticationOptions({
    rpID: new URL(origin).hostname,
    userVerification: "required",
  });
  remember(options.challenge);
  return options;
}

export async function finishSignIn(origin: string, response: SignInReply): Promise<User | undefined> {
  const passkey = db.prepare("SELECT * FROM passkeys WHERE id = ?").get(response.id) as Passkey | undefined;
  if (!passkey) return;
  const { verified, authenticationInfo } = await verifyAuthenticationResponse({
    response,
    expectedChallenge: spend,
    ...place(origin),
    credential: { id: passkey.id, publicKey: passkey.public_key, counter: passkey.counter },
  });
  if (!verified) return;
  db.prepare("UPDATE passkeys SET counter = ? WHERE id = ?").run(authenticationInfo.newCounter, passkey.id);
  return getUser(passkey.user_id);
}
