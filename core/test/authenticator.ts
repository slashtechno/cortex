// A software passkey authenticator: a P-256 key that answers registration and sign-in options with real, signed WebAuthn responses.
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { isoBase64URL, isoCBOR } from "@simplewebauthn/server/helpers";

const sha256 = (b: Uint8Array | string) => createHash("sha256").update(b).digest();
const u32 = (n: number) => Buffer.from([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
const b64 = (b: Uint8Array) => isoBase64URL.fromBuffer(new Uint8Array(b));

// Flags: user present, user verified, and attested credential data.
const UP_UV = 0x05;
const UP_UV_AT = 0x45;

type Options = { challenge: string; rp?: { id?: string }; rpId?: string };

/** `origin` and `rpId` default to what the page would use; a test overrides them to forge a wrong one. */
export function softAuthenticator() {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" });
  const credentialId = randomBytes(16);
  let counter = 0;

  const clientData = (type: string, challenge: string, origin: string) => Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));

  return {
    id: b64(credentialId),
    /** Sets the next signature counter, to replay an older one. */
    setCounter: (n: number) => void (counter = n),

    create(options: unknown, o: { origin: string; rpId?: string }) {
      const opts = options as Options;
      const rpId = o.rpId ?? opts.rp!.id!;
      const cose = new Map<number, number | Uint8Array>([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, isoBase64URL.toBuffer(jwk.x!)],
        [-3, isoBase64URL.toBuffer(jwk.y!)],
      ]);
      const idLen = Buffer.from([credentialId.length >> 8, credentialId.length & 255]);
      const authData = Buffer.concat([sha256(rpId), Buffer.from([UP_UV_AT]), u32(counter), Buffer.alloc(16), idLen, credentialId, Buffer.from(isoCBOR.encode(cose))]);
      const attestation = isoCBOR.encode(
        new Map<string, string | Map<string, string> | Uint8Array>([
          ["fmt", "none"],
          ["attStmt", new Map<string, string>()],
          ["authData", new Uint8Array(authData)],
        ]),
      );
      return {
        id: b64(credentialId),
        rawId: b64(credentialId),
        type: "public-key",
        clientExtensionResults: {},
        response: { clientDataJSON: b64(clientData("webauthn.create", opts.challenge, o.origin)), attestationObject: b64(attestation), transports: ["internal"] },
      };
    },

    get(options: unknown, o: { origin: string; rpId?: string }) {
      const opts = options as Options;
      counter++;
      const authData = Buffer.concat([sha256(o.rpId ?? opts.rpId!), Buffer.from([UP_UV]), u32(counter)]);
      const cd = clientData("webauthn.get", opts.challenge, o.origin);
      const signature = sign("sha256", Buffer.concat([authData, sha256(cd)]), privateKey);
      return {
        id: b64(credentialId),
        rawId: b64(credentialId),
        type: "public-key",
        clientExtensionResults: {},
        response: { clientDataJSON: b64(cd), authenticatorData: b64(authData), signature: b64(signature), userHandle: b64(new TextEncoder().encode("cortex-owner")) },
      };
    },
  };
}
