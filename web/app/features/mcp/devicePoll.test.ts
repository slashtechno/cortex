import { describe, expect, test } from "bun:test";
import { pollDeviceFlow, type DevicePollBody } from "./devicePoll.ts";

const instant = async () => {};

describe("pollDeviceFlow", () => {
  test("retries after a thrown poll and still reaches connected", async () => {
    const responses: Array<DevicePollBody | Error> = [new Error("offline"), { status: "pending" }, { status: "connected" }];
    let calls = 0;
    const outcome = await pollDeviceFlow({
      intervalSeconds: 5,
      signal: new AbortController().signal,
      sleepFn: instant,
      pollOnce: async () => {
        const r = responses[calls++];
        if (r instanceof Error) throw r;
        return r;
      },
    });
    expect(outcome).toEqual({ status: "connected" });
    expect(calls).toBe(3);
  });

  test("returns a server-reported error", async () => {
    const outcome = await pollDeviceFlow({
      intervalSeconds: 5,
      signal: new AbortController().signal,
      sleepFn: instant,
      pollOnce: async () => ({ status: "error", error: "expired" }),
    });
    expect(outcome).toEqual({ status: "error", error: "expired" });
  });

  test("uses the interval the server asks for", async () => {
    const waits: number[] = [];
    const responses: DevicePollBody[] = [{ status: "pending", intervalSeconds: 10 }, { status: "connected" }];
    let i = 0;
    await pollDeviceFlow({
      intervalSeconds: 5,
      signal: new AbortController().signal,
      sleepFn: async (ms) => {
        waits.push(ms);
      },
      pollOnce: async () => responses[i++],
    });
    expect(waits).toEqual([5000, 10000]);
  });

  test("stops without polling once aborted", async () => {
    const controller = new AbortController();
    let polled = false;
    const outcome = await pollDeviceFlow({
      intervalSeconds: 5,
      signal: controller.signal,
      sleepFn: async () => controller.abort(),
      pollOnce: async () => {
        polled = true;
        return { status: "pending" };
      },
    });
    expect(outcome).toEqual({ status: "cancelled" });
    expect(polled).toBe(false);
  });
});
