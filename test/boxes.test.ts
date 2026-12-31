// Runs against a real pouch box: POUCH_URL, POUCH_TOKEN and POUCH_BOX say which. Skipped without them.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, before, test } from "node:test";
import { type Connection, connect, newSshKey } from "../server/boxes/connection.ts";
import { addSshKey, getBox, PouchError } from "../server/boxes/pouch.ts";
import {
  changesSince,
  deleteSnapshots,
  restoreSnapshot,
  takeSnapshot,
} from "../server/sessions/snapshots.ts";

const { POUCH_URL: url = "", POUCH_TOKEN: token = "", POUCH_BOX: name = "" } = process.env;
const pouch = { url, token };

test("a box", { skip: !url, concurrency: true }, async (t) => {
  let box: Connection;
  let closed = 0;
  before(async () => {
    const key = newSshKey();
    await addSshKey(pouch, key.open);
    box = await connect(pouch, name, key.secret, () => closed++);
  });
  after(async () => {
    box.close();
    while (!closed) await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(closed, 1);
  });

  await Promise.all([
    t.test("runs a command, with its input, output and exit code", async () => {
      assert.deepEqual(await box.run("cat; echo oops >&2; exit 3", "hello"), {
        code: 3,
        out: "hello",
        err: "oops\n",
      });
    }),

    t.test("runs more programs at once than one SSH connection carries", async () => {
      const running = Array.from({ length: 25 }, (_, index) => box.run(`sleep 1; echo ${index}`));
      const answers = await Promise.all(running);
      assert.deepEqual(
        answers.map(({ out }) => Number(out)),
        [...answers.keys()],
      );
    }),

    t.test("undo covers projects with a git of their own inside the folder", async () => {
      const id = `test-${crypto.randomUUID()}`;
      const folder = `/home/dev/test/${id}`;
      const inFolder = async (command: string) => (await box.run(`cd ${folder} && ${command}`)).out;
      await box.run(`mkdir -p "${folder}/my api" && cd ${folder} && echo 1 > top && echo log > .gitignore
        cd "my api" && git init -q && echo 1 > in && echo 1 > gone && echo x > .gitignore && git add .`);
      const before = await takeSnapshot(box, id, folder);
      await inFolder(`echo 2 > top; echo 2 > "my api/in"; echo 2 > "my api/new"; rm "my api/gone"`);
      const changes = await changesSince(box, id, folder, before);
      for (const file of ["top", "my api/in", "my api/new", "my api/gone"])
        assert.ok(changes.includes(file), `${file} is not in:\n${changes}`);
      await restoreSnapshot(box, id, folder, before);
      assert.equal(await inFolder(`cat top "my api/in" "my api/gone"; ls "my api"`), "1\n1\n1\ngone\nin\n");
      await deleteSnapshots(box, id);
      await box.run(`rm -rf ${folder}`);
    }),

    t.test("a program in the box can reach Cortex", async () => {
      const server = createServer((_request, response) => response.end("from Cortex"));
      const port = await box.listen((stream) => server.emit("connection", stream));
      assert.equal((await box.run(`curl -s localhost:${port}`)).out, "from Cortex");
    }),

    t.test("a missing box says so in the words pouch uses", async () => {
      await assert.rejects(
        getBox(pouch, "no-such-box"),
        (error) => error instanceof PouchError && error.status === 404,
      );
    }),

    t.test("a key pouch was never given is refused", async () => {
      const { secret } = newSshKey();
      await assert.rejects(connect(pouch, name, secret, () => {}));
    }),
  ]);
});
