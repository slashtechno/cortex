// A pouch that is there but does not answer, as on a busy computer.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { addUser } from "../server/auth/users.ts";
import { setSetting } from "../server/db.ts";
import { startCommand } from "../server/sessions/command.ts";
import { sendMessage, stopSession } from "../server/sessions/runs.ts";
import { addSession, getSession } from "../server/sessions/store.ts";

let asked = 0;
const pouch = createServer(() => asked++).listen(0, "127.0.0.1");
before(async () => void (pouch.listening || (await once(pouch, "listening"))));
after(() => {
  pouch.close();
  pouch.closeAllConnections();
});

test("a slow pouch is not asked again before it answers, and Stop does not wait for it", async (t) => {
  const user = addUser("robin").id;
  setSetting(user, "pouch", { url: `http://127.0.0.1:${(pouch.address() as AddressInfo).port}`, token: "" });
  setSetting(user, "sshKey", { secret: "" });
  const { id } = addSession({
    user_id: user,
    title: "",
    box: "b",
    folder: "/",
    account_id: null,
    model: "m",
    mode: "auto",
  });
  t.mock.timers.enable({ apis: ["setInterval"] });
  startCommand();
  t.mock.timers.tick(100_000);
  await sleep(100);
  assert.equal(asked, 1);

  sendMessage(id, "hello");
  await sleep(100);
  assert.equal(asked, 2); // it waits for the box
  const stopped = stopSession(id).then(() => "stopped");
  assert.equal(await Promise.race([stopped, sleep(2000, "still waiting")]), "stopped");
  assert.equal(getSession(id).working, 0);
});
