// Lets git in a box push and sign as the user. The key stays in Cortex: a box asks for each signature, over a
// socket that works like ssh-agent's, so there is nothing in the box to steal, and removing the key here ends it.

import { randomUUID } from "node:crypto";
import { type Duplex, Transform } from "node:stream";
import ssh2, { type ParsedKey } from "ssh2";
import { getSetting, setSetting } from "../db.ts";
import { parseSsh, pushKey, signingKey } from "./keys.ts";
import { home } from "./shell.ts";
import type { OpenBox } from "./ssh.ts";
import { choicesOf } from "./store.ts";

/** sign says what signs every commit, if anything: the push key, or one of its own. */
export type Git = { sign: "no" | "push" | "own"; name: string; email: string };

const saved = (userId: string): Git => getSetting<Git>(userId, "git") ?? { sign: "no", name: "", email: "" };

export function getGit(userId: string) {
  const git = saved(userId);
  return { ...git, key: pushKey(userId)?.label ?? null, signingKey: signingKey(userId)?.label ?? null };
}

export const changeGit = (userId: string, change: Partial<Git>) =>
  setSetting(userId, "git", { ...saved(userId), ...change });

/** The keys a box may use now: one to push with, and one that signs every commit. */
export function keysFor(userId: string, box: string) {
  const { sign } = getGit(userId);
  if (!choicesOf(userId, box).git) return { push: null, signer: null };
  const push = pushKey(userId);
  return { push, signer: { no: null, push, own: signingKey(userId) }[sign] };
}

/** The one to push with comes first, because ssh tries them in turn. */
function sshKeys(userId: string, box: string): ParsedKey[] {
  const { push, signer } = keysFor(userId, box);
  const keys = new Set([push, signer?.type === "ssh" ? signer : null].filter((key) => key !== null));
  return [...keys].map(({ secret, passphrase }) => parseSsh(secret, passphrase));
}

/**
 * Answers the box's requests for as long as it is connected. Returns the socket's place, which is new for
 * each connection: an old one that ends late deletes its socket, and must not take the next one's with it.
 */
export async function lendGitKey(userId: string, name: string, box: OpenBox) {
  const socket = `/tmp/cortex-git-${randomUUID()}.sock`;
  // A connection that broke leaves its socket behind.
  await box.run('for s in /tmp/cortex-git-*.sock; do ss -xlH | grep -qF "$s" || rm -f "$s"; done');
  await box.listenOnSocket(socket, (stream) => answer(userId, name, stream));
  return socket;
}

function answer(userId: string, box: string, stream: Duplex) {
  const agent = new ssh2.AgentProtocol(false);
  // Looked up for each request, so that taking a key away works at once.
  agent.on("identities", (request) => agent.getIdentitiesReply(request, sshKeys(userId, box)));
  agent.on("sign", (request, wanted, data, { hash }) => {
    const key = sshKeys(userId, box).find((key) => key.getPublicSSH().equals(wanted.getPublicSSH()));
    const signature = key?.sign(data, hash);
    if (signature && !(signature instanceof Error)) agent.signReply(request, signature);
    else agent.failureReply(request);
  });
  agent.on("error", () => stream.destroy()); // the program in the box sent something else
  stream.on("error", () => {});
  stream
    .pipe(withoutUnknown())
    .on("error", () => stream.destroy())
    .pipe(agent)
    .pipe(stream);
}

/**
 * ssh2 answers a message it does not know, but then reads its contents as the next message. ssh sends one
 * before every login. This cuts such a message down to its type. Each is a length, a type and contents.
 */
function withoutUnknown() {
  const signRequest = 13; // the only one with contents that ssh2 knows
  const longest = 256 * 1024; // as in ssh itself
  let rest = Buffer.alloc(0);
  return new Transform({
    transform(bytes: Buffer, _encoding, done) {
      rest = Buffer.concat([rest, bytes]);
      while (rest.length >= 5) {
        const end = 4 + rest.readUInt32BE(0);
        if (end > longest) return done(new Error("Not a message for an SSH agent"));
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
export function gitEnv(userId: string, box: string, socket: string): Record<string, string> {
  const { name, email } = getGit(userId);
  const { push, signer } = keysFor(userId, box);
  if (!push && !signer) return {};
  const id = signer?.label.split(" ")[0] ?? "";
  const settings = {
    ...(name && { "user.name": name }),
    ...(email && { "user.email": email }),
    // Off is said too: a box set up to sign with a key on the user's own computer could not commit without them.
    "commit.gpgsign": String(Boolean(signer)),
    ...(signer?.type === "ssh" && { "user.signingkey": `key::${signer.label}`, "gpg.format": "ssh" }),
    ...(signer?.type === "gpg" && {
      "user.signingkey": id,
      "gpg.format": "openpgp",
      "gpg.program": `${home}/.cortex/gpg`,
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
