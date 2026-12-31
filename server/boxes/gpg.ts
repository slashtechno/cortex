// A GPG key that signs commits made in boxes. It stays in Cortex; see gpg.sh for the other end.
import { createMessage, decryptKey, readPrivateKey, sign } from "openpgp";
import { getSetting, setSetting } from "../db.ts";

/** secret is kept without its passphrase, because nobody is there to type it. */
type GpgKey = { secret: string; id: string; owner: string };

export function getGpgKey(userId: string) {
  const key = getSetting<GpgKey>(userId, "gpgKey");
  return key ? { id: key.id, owner: key.owner } : null;
}

/** Saves what "gpg --export-secret-keys --armor" prints, or only a signing subkey of it. */
export async function setGpgKey(userId: string, armoredKey: string, passphrase: string) {
  let key = await readPrivateKey({ armoredKey }).catch(() => {
    throw new Error("That is not a private GPG key. It starts with: BEGIN PGP PRIVATE KEY BLOCK");
  });
  const signer = await key.getSigningKey().catch(() => {
    throw new Error("That key cannot sign, or it has expired.");
  });
  if (!signer.isDecrypted()) {
    if (!passphrase) throw new Error("Enter the key's passphrase");
    key = await decryptKey({ privateKey: key, passphrase }).catch(() => {
      throw new Error("The passphrase is wrong");
    });
  }
  const owner = (await key.getPrimaryUser()).user.userID?.userID ?? "";
  const id = signer.getKeyID().toHex().toUpperCase();
  setSetting(userId, "gpgKey", { secret: key.armor(), id, owner } satisfies GpgKey);
}

export const deleteGpgKey = (userId: string) => setSetting(userId, "gpgKey", null);

/** The signature for a commit or tag, in the form git stores. */
export async function signWithGpg(userId: string, content: Uint8Array): Promise<string> {
  const saved = getSetting<GpgKey>(userId, "gpgKey");
  if (!saved) throw new Error("There is no GPG key in Cortex");
  const signingKeys = await readPrivateKey({ armoredKey: saved.secret });
  return sign({ message: await createMessage({ binary: content }), signingKeys, detached: true });
}
