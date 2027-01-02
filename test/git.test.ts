import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Duplex, duplexPair } from "node:stream";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { generateKey, type SecretKeyPacket } from "openpgp";
import { changeGit, getGit, gitEnv, lendGitKey } from "../server/boxes/git.ts";
import { createPushKey, removeKey, useOwnKey } from "../server/boxes/keys.ts";
import type { OpenBox } from "../server/boxes/ssh.ts";
import { saveChoices } from "../server/boxes/store.ts";
import { db } from "../server/db.ts";

// ssh sends a message before every login that ssh2 does not know, and ssh2 then misread the next one.
test("the lent key is offered to ssh, not only to programs that ask nothing else first", async () => {
  db.prepare("INSERT INTO users (id, name, created_at) VALUES ('git', 'git', 0)").run();
  createPushKey("git");
  const [ssh, cortex] = duplexPair();
  const listenOnSocket = async (_path: string, onConnection: (stream: Duplex) => void) =>
    onConnection(cortex);
  await lendGitKey("git", "box", { run: async () => {}, listenOnSocket } as unknown as OpenBox);

  const sessionBind = Buffer.concat([Buffer.from([0, 0, 0, 9, 27]), Buffer.from("contents")]);
  const listKeys = Buffer.from([0, 0, 0, 1, 11]);
  const sent = Buffer.concat([sessionBind, listKeys]);
  ssh.write(sent.subarray(0, 7)); // in two pieces, as a network may deliver it
  ssh.write(sent.subarray(7));
  const pieces: Buffer[] = [];
  ssh.on("data", (bytes) => pieces.push(bytes));
  await sleep(20);
  const answer = Buffer.concat(pieces);
  assert.deepEqual([...answer.subarray(0, 5)], [0, 0, 0, 1, 5]); // "no" to the first
  assert.equal(answer[9], 12); // a list of keys
  assert.match(answer.toString("latin1"), /ssh-ed25519/);
});

test("a private key of the user's own works with its passphrase, and a mistake says what is wrong", async () => {
  const folder = mkdtempSync(join(tmpdir(), "cortex-keys-"));
  const create = (type: string) => {
    const file = join(folder, type);
    execFileSync("ssh-keygen", ["-q", "-t", type, "-N", "secret", "-f", file]);
    return { secret: readFileSync(file, "utf8"), open: readFileSync(`${file}.pub`, "utf8") };
  };
  const own = create("ed25519");
  await assert.rejects(useOwnKey("git", "push", own.secret, ""), /Enter the key's passphrase/);
  await assert.rejects(useOwnKey("git", "push", own.secret, "wrong"), /passphrase is wrong/);
  await assert.rejects(useOwnKey("git", "push", own.open, ""), /public key/);
  await assert.rejects(useOwnKey("git", "push", create("ecdsa").secret, "secret"), /ed25519 and RSA/);
  await useOwnKey("git", "push", own.secret, "secret");
  assert.equal(getGit("git").key?.split(" ")[1], own.open.split(" ")[1]);
  rmSync(folder, { recursive: true });
});

test("a box that is switched off gets no key, and neither does any box once the key is removed", () => {
  createPushKey("git");
  changeGit("git", { sign: "push", name: "", email: "" });
  saveChoices("git", "untrusted", {
    git: false,
    memories: true,
    others: "off",
    without: [],
    quiet: 60,
    start: {},
  });
  assert.ok(gitEnv("git", "box", "/s").SSH_AUTH_SOCK);
  assert.deepEqual(gitEnv("git", "untrusted", "/s"), {});
  removeKey("git", "push");
  assert.deepEqual(gitEnv("git", "box", "/s"), {});
});

// Most GPG keys sign with their main part, which --export-secret-subkeys leaves out.
test("a GPG key without the part that signs is refused when it is added", async () => {
  const { privateKey } = await generateKey({ userIDs: [{ name: "Robin" }], format: "object" });
  const whole = privateKey.armor();
  (privateKey.keyPacket as SecretKeyPacket).makeDummy();
  await assert.rejects(useOwnKey("git", "sign", privateKey.armor(), ""), /part that signs is missing/);
  await useOwnKey("git", "sign", whole, "");
});
