// Lets git in a box push and sign as the user. The key stays in Cortex: a box asks for each signature, over a
// socket that works like ssh-agent's, so there is nothing in the box to steal and turning this off ends it.
import { randomUUID } from "node:crypto";
import { type Duplex, Transform } from "node:stream";
import ssh2, { type ParsedKey } from "ssh2";
import { getSetting, setSetting } from "../db.ts";
import type { Connection } from "./connection.ts";
import { getGpgKey } from "./gpg.ts";

/** on lends the key, which is enough to push. sign says what else signs every commit, if anything. */
export type Git = { on: boolean; sign: "no" | "ssh" | "gpg"; name: string; email: string };
type Key = { secret: string; open: string };

export function getGit(userId: string) {
  const git = getSetting<Git>(userId, "git") ?? { on: false, sign: "no", name: "", email: "" };
  return { ...git, key: gitKey(userId).open, gpg: getGpgKey(userId) };
}

export const setGit = (userId: string, git: Git) => setSetting(userId, "git", git);

/** Made on first use, and one for all boxes, so that it is added to a site like GitHub only once. */
function gitKey(userId: string): Key {
  const saved = getSetting<Key>(userId, "gitKey");
  if (saved) return saved;
  const pair = ssh2.utils.generateKeyPairSync("ed25519", { comment: "cortex" });
  const key = { secret: pair.private, open: pair.public };
  setSetting(userId, "gitKey", key);
  return key;
}

/**
 * Answers the box's requests for as long as it is connected. Returns the socket's place, which is new for
 * each connection: an old one that ends late deletes its socket, and must not take the next one's with it.
 */
export async function lendGitKey(userId: string, box: Connection) {
  const socket = `/tmp/cortex-git-${randomUUID()}.sock`;
  // A connection that broke leaves its socket behind.
  await box.run('for s in /tmp/cortex-git-*.sock; do ss -xlH | grep -qF "$s" || rm -f "$s"; done');
  await box.listenOnSocket(socket, (stream) => answer(userId, stream));
  return socket;
}

function answer(userId: string, stream: Duplex) {
  const agent = new ssh2.AgentProtocol(false);
  // Looked up for each request, so that turning it off works at once.
  const key = () =>
    getGit(userId).on ? (ssh2.utils.parseKey(gitKey(userId).secret) as ParsedKey) : undefined;
  agent.on("identities", (request) => {
    const lent = key();
    agent.getIdentitiesReply(request, lent ? [lent] : []);
  });
  agent.on("sign", (request, _wanted, data) => {
    const signature = key()?.sign(data);
    if (signature && !(signature instanceof Error)) agent.signReply(request, signature);
    else agent.failureReply(request);
  });
  agent.on("error", () => stream.destroy()); // the program in the box sent something else
  stream.on("error", () => {});
  stream.pipe(withoutUnknown()).pipe(agent).pipe(stream);
}

/**
 * ssh2 answers a message it does not know, but then reads its contents as the next message. ssh sends one
 * before every login. This cuts such a message down to its type. Each is a length, a type and contents.
 */
function withoutUnknown() {
  const signRequest = 13; // the only one with contents that ssh2 knows
  let rest = Buffer.alloc(0);
  return new Transform({
    transform(bytes: Buffer, _encoding, done) {
      rest = Buffer.concat([rest, bytes]);
      while (rest.length >= 5) {
        const end = 4 + rest.readUInt32BE(0);
        if (rest.length < end) break;
        const type = rest[4]!;
        this.push(type === signRequest ? rest.subarray(0, end) : Buffer.from([0, 0, 0, 1, type]));
        rest = rest.subarray(end);
      }
      done();
    },
  });
}

/** What programs started by Cortex need to use the key. The box's own git settings stay as they are. */
export function gitEnv(userId: string, socket: string): Record<string, string> {
  const { on, sign, name, email, key, gpg } = getGit(userId);
  if (!on) return {};
  const settings = {
    "user.name": name,
    "user.email": email,
    // Off is said too: a box set up to sign with a key on the user's own computer could not commit without them.
    "commit.gpgsign": String(sign !== "no"),
    ...(sign === "ssh" && { "user.signingkey": `key::${key}`, "gpg.format": "ssh" }),
    ...(sign === "gpg" && {
      "user.signingkey": gpg?.id ?? "",
      "gpg.format": "openpgp",
      "gpg.program": "/home/dev/.cortex/gpg",
    }),
    "core.sshCommand": "ssh -o StrictHostKeyChecking=accept-new", // nobody is there to answer about a new host
  };
  const env: Record<string, string> = { SSH_AUTH_SOCK: socket };
  Object.entries(settings).forEach(([setting, value], index) => {
    env[`GIT_CONFIG_KEY_${index}`] = setting;
    env[`GIT_CONFIG_VALUE_${index}`] = value;
    env.GIT_CONFIG_COUNT = String(index + 1);
  });
  return env;
}
