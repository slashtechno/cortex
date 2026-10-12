// Reclaiming space rewrites the databases, so it refuses while a chat is working.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { installFakes } from "../helpers/fakeRuntime.ts";
import { makeSession, setStatus } from "../helpers/fixtures.ts";

const { db } = await import("../../src/db/client.ts");
const { reclaimSpace } = await import("../../src/storage/vacuum.ts");
const { ChatError } = await import("../../src/errors.ts");

let fakes: ReturnType<typeof installFakes>;
const settleAll = () => db.query("UPDATE sessions SET status = 'IDLE'").run();
// Any running chat, from an earlier file in the same process or a failed assertion here, would refuse the reclaim.
beforeEach(() => {
  fakes = installFakes();
  settleAll();
});
afterEach(settleAll);

test("rewrites the run store and reports both sizes", async () => {
  const s = makeSession({});
  setStatus(s.id, "FINISHED");
  const { before, after } = await reclaimSpace();
  expect(fakes.runtime.reclaimed).toBe(1);
  expect(Object.keys(before).sort()).toEqual(["cortexBytes", "runsBytes"]);
  expect(Object.keys(after).sort()).toEqual(["cortexBytes", "runsBytes"]);
});

test("a running chat refuses it", async () => {
  const s = makeSession({});
  setStatus(s.id, "RUNNING");
  const err = await reclaimSpace().catch((e) => e);
  expect(err).toBeInstanceOf(ChatError);
  expect(err.status).toBe(409);
  expect(fakes.runtime.reclaimed).toBe(0);
});

test("a chat waiting for an answer does not", async () => {
  const s = makeSession({});
  setStatus(s.id, "WAITING_FOR_CONFIRMATION");
  await reclaimSpace();
  expect(fakes.runtime.reclaimed).toBe(1);
});
