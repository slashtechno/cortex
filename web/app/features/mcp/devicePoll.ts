export type DevicePollBody =
  | { status: "connected" }
  | { status: "pending"; intervalSeconds?: number }
  | { status: "error"; error: string };

export type DevicePollOutcome = Exclude<DevicePollBody, { status: "pending" }> | { status: "cancelled" };

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true }
    );
  });
}

/**
 * Polls until the flow connects, fails, or is aborted. A poll that throws (network drop, laptop
 * sleep) is retried at the same interval, so the flow survives a connection blip.
 */
export async function pollDeviceFlow(opts: {
  pollOnce: () => Promise<DevicePollBody>;
  intervalSeconds: number;
  signal: AbortSignal;
  sleepFn?: (ms: number, signal: AbortSignal) => Promise<void>;
}): Promise<DevicePollOutcome> {
  const wait = opts.sleepFn ?? sleep;
  let interval = opts.intervalSeconds;
  while (true) {
    await wait(interval * 1000, opts.signal);
    if (opts.signal.aborted) return { status: "cancelled" };
    let body: DevicePollBody;
    try {
      body = await opts.pollOnce();
    } catch {
      continue;
    }
    if (body.status !== "pending") return body;
    interval = body.intervalSeconds ?? interval;
  }
}
