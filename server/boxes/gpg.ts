// Signing commits with a GPG key. The other end is gpg.sh, which git in a box runs instead of gpg. To drop GPG,
// delete both files and what mentions them: SSH keys do the same without any of this.
import { Hono } from "hono";
import { createMessage, decryptKey, readPrivateKey, sign } from "openpgp";
import { keysFor } from "./git.ts";
import type { Key } from "./keys.ts";
import { boxForToken } from "./live.ts";

/** Fails with what is wrong, or gives the key's id and owner. */
export async function checkGpg(secret: string, passphrase: string) {
  const key = await openGpg(secret, passphrase);
  const signer = await key.getSigningKey().catch(() => {
    throw new Error("That key cannot sign, or it has expired.");
  });
  // A file with only the subkeys has an empty main key, and most keys sign with the main one.
  await signWithGpg({ secret, passphrase }, Buffer.from("test")).catch(() => {
    throw new Error("The part that signs is missing. Export the whole key with --export-secret-keys.");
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
export async function signWithGpg(
  { secret, passphrase }: Pick<Key, "secret" | "passphrase">,
  content: Uint8Array,
): Promise<string> {
  const message = await createMessage({ binary: content });
  return sign({ message, signingKeys: await openGpg(secret, passphrase), detached: true });
}

/** Plain text, because a shell script reads it: gpg.sh. */
export const signingApi = new Hono()
  .post("/sign", async (c) => {
    const box = boxForToken((c.req.header("authorization") ?? "").replace(/^Bearer /, ""));
    if (!box) return c.text("Cortex does not know this box. Try again in a moment.", 401);
    const key = keysFor(box.userId, box.name).signer;
    if (key?.type !== "gpg") return c.text("Signing with GPG is off in Cortex.", 403);
    return c.text(await signWithGpg(key, new Uint8Array(await c.req.arrayBuffer())));
  })
  .onError((error, c) => c.text(error.message, 409));
