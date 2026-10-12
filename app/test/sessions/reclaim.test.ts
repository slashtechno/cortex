// Reclaiming space rewrites the databases, so it refuses while a chat is working.
import { beforeEach, expect, test } from "bun:test";
import { installFakes } from "../helpers/fakeRuntime.ts";
import { makeSession, setStatus } from "../helpers/fixtures.ts";

const { reclaimSpace } = await import("../../src/storage/vacuum.ts");
const { ChatError } = await import("../../src/sessions/service.ts");

let fakes: ReturnType<typeof installFakes>;
beforeEach(() => {
  fakes = installFakes();
});

test("rewrites the run store and reports both sizes", async () => {
  const s = makeSession({});
  setStatus(s.id, "FINISHED");
  const { before, after } = await reclaimSpace();
  expect(fakes.runtime.reclaimed).toBe(1);
  expect(after.cortexBytes).toBeLessThanOrEqual(before.cortexBytes);
});

test("a running chat refuses it", async () => {
  const s = makeSession({});
  setStatus(s.id, "RUNNING");
  const err = await reclaimSpace().catch((e) => e);
  expect(err).toBeInstanceOf(ChatError);
  expect(err.status).toBe(409);
  expect(fakes.runtime.reclaimed).toBe(0);
  setStatus(s.id, "FINISHED");
});

test("a chat waiting for an answer does not", async () => {
  const s = makeSession({});
  setStatus(s.id, "WAITING_FOR_CONFIRMATION");
  await reclaimSpace();
  expect(fakes.runtime.reclaimed).toBe(1);
});
