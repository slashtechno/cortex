// The keys that act as the user: one to push with, and perhaps another to sign commits with. They stay in
// Cortex, and a box asks for each signature: see git.ts for SSH and gpg.sh for GPG.
import { createMessage, decryptKey, readPrivateKey, sign } from "openpgp";
import ssh2, { type ParsedKey } from "ssh2";
import { getSetting, setSetting } from "../db.ts";

/** passphrase is kept too, because nobody is there to type it. label is what the user adds to a Git server. */
type Key = { type: "ssh" | "gpg"; secret: string; passphrase: string; label: string };
export type Use = "push" | "sign";

const setting = { push: "pushKey", sign: "signingKey" };
const saved = (userId: string, use: Use) => getSetting<Key>(userId, setting[use]);

/** Created on first use, and one for all boxes, so that it is added to a Git server only once. */
export function pushKey(userId: string): Key {
  return saved(userId, "push") ?? createPushKey(userId);
}

export function createPushKey(userId: string): Key {
  const pair = ssh2.utils.generateKeyPairSync("ed25519", { comment: "cortex" });
  const key: Key = { type: "ssh", secret: pair.private, passphrase: "", label: pair.public };
  setSetting(userId, setting.push, key);
  return key;
}

export const signingKey = (userId: string) => saved(userId, "sign");
export const forgetSigningKey = (userId: string) => setSetting(userId, setting.sign, null);

/** Saves a private key the user has already. */
export async function useOwnKey(userId: string, use: Use, secret: string, passphrase: string) {
  const gpg = secret.includes("BEGIN PGP");
  if (gpg && use === "push") throw new Error("Pushing needs an SSH key. A GPG key can only sign.");
  const label = gpg ? await checkGpg(secret, passphrase) : publicPart(parseSsh(secret, passphrase));
  setSetting(userId, setting[use], { type: gpg ? "gpg" : "ssh", secret, passphrase, label } satisfies Key);
}

export function parseSsh(secret: string, passphrase: string): ParsedKey {
  const key = ssh2.utils.parseKey(secret, passphrase || undefined);
  if (key instanceof Error) {
    if (!/passphrase|integrity|decrypt/i.test(key.message))
      throw new Error("That is not a private key Cortex can use. It starts with: -----BEGIN");
    throw new Error(passphrase ? "The passphrase is wrong" : "Enter the key's passphrase");
  }
  if (!key.isPrivateKey()) throw new Error("That is the public key. Paste the private one.");
  // ssh2 writes the signatures of other sorts in a form that ssh does not take from an agent.
  if (!["ssh-ed25519", "ssh-rsa"].includes(key.type))
    throw new Error(`Cortex can use ed25519 and RSA keys, and this is ${key.type}.`);
  return key;
}

const publicPart = (key: ParsedKey) =>
  `${key.type} ${key.getPublicSSH().toString("base64")} ${key.comment ?? ""}`.trim();

/** Fails with what is wrong, or gives the key's id and owner. */
async function checkGpg(secret: string, passphrase: string) {
  const key = await openGpg(secret, passphrase);
  const signer = await key.getSigningKey().catch(() => {
    throw new Error("That key cannot sign, or it has expired.");
  });
  const owner = (await key.getPrimaryUser()).user.userID?.userID ?? "";
  return `${signer.getKeyID().toHex().toUpperCase()} ${owner}`.trim();
}

async function openGpg(armoredKey: string, passphrase: string) {
  const key = await readPrivateKey({ armoredKey }).catch(() => {
    throw new Error("That is not a private GPG key. It starts with: -----BEGIN PGP PRIVATE KEY BLOCK");
  });
  // A key exported as only its signing part has an empty main key, so the parts say whether it is locked.
  if (key.getKeys().every((part) => part.isDecrypted())) return key;
  if (!passphrase) throw new Error("Enter the key's passphrase");
  return decryptKey({ privateKey: key, passphrase }).catch(() => {
    throw new Error("The passphrase is wrong");
  });
}

/** The signature for a commit or tag, in the form git stores. */
export async function signWithGpg({ secret, passphrase }: Key, content: Uint8Array): Promise<string> {
  const message = await createMessage({ binary: content });
  return sign({ message, signingKeys: await openGpg(secret, passphrase), detached: true });
}
