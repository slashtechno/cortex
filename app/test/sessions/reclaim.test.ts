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

test("a running chat, or one waiting for an answer, refuses it", async () => {
  for (const status of ["RUNNING", "WAITING_FOR_CONFIRMATION"] as const) {
    const s = makeSession({});
    setStatus(s.id, status);
    const err = await reclaimSpace().catch((e) => e);
    expect(err).toBeInstanceOf(ChatError);
    expect(err.status).toBe(409);
    setStatus(s.id, "FINISHED");
  }
  expect(fakes.runtime.reclaimed).toBe(0);
});
