import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Duplex, duplexPair } from "node:stream";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import type { Connection } from "../server/boxes/connection.ts";
import { getGit, lendGitKey, setGit } from "../server/boxes/git.ts";
import { useOwnKey } from "../server/boxes/keys.ts";
import { db } from "../server/db.ts";

// ssh sends a message before every login that ssh2 does not know, and ssh2 then misread the next one.
test("the lent key is offered to ssh, not only to programs that ask nothing else first", async () => {
  db.prepare("INSERT INTO users (id, name, created_at) VALUES ('git', 'git', 0)").run();
  setGit("git", { on: true, sign: "no", name: "Robin", email: "robin@example.com" });
  const [ssh, cortex] = duplexPair();
  const listenOnSocket = async (_path: string, onConnection: (stream: Duplex) => void) =>
    onConnection(cortex);
  await lendGitKey("git", { run: async () => {}, listenOnSocket } as unknown as Connection);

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
  assert.equal(getGit("git").key.split(" ")[1], own.open.split(" ")[1]);
  rmSync(folder, { recursive: true });
});
