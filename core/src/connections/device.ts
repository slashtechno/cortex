// Device sign-ins in progress: asks the server for the tokens at its pace until they come, the code expires or it refuses.
import type { Store } from "../store/index.ts";
import type { Connections as Port } from "../ports/connections.ts";
import type { Access } from "./access.ts";

export type DeviceSignIns = ReturnType<typeof createDeviceSignIns>;

/** `signedIn` runs once the tokens arrive. */
export function createDeviceSignIns(o: { store: Store; port: Port; access: Access; now: () => number; sleep: (ms: number) => Promise<void>; signedIn: (id: string) => Promise<unknown> }) {
  const { store, port, access, now, sleep } = o;
  // Not kept across a restart: the row then offers to start again.
  const asking = new Map<string, symbol>();

  async function ask(id: string) {
    const mine = Symbol(id);
    asking.set(id, mine);
    const live = () => (asking.get(id) === mine ? store.connection(id) : null);
    const stop = (error: string | null) => {
      const s = access.oauthStore(id).load();
      if (s.device) access.oauthStore(id).save({ ...s, device: undefined });
      store.setConnection(id, { status: "needs_auth", error });
    };
    try {
      for (;;) {
        const device = live() && access.oauthStore(id).load().device;
        if (!device) return;
        if (now() >= device.expiresAt) return stop("The code expired before it was entered. Start again.");
        await sleep(device.intervalSec * 1000);
        const c = live();
        if (!c) return;
        if (await port.pollAuthorize?.({ ...access.target(c), oauth: access.oauthStore(id) })) {
          asking.delete(id);
          await o.signedIn(id);
          return;
        }
      }
    } catch (e) {
      if (live()) stop(e instanceof Error ? e.message : String(e));
    } finally {
      if (asking.get(id) === mine) asking.delete(id);
    }
  }

  return {
    start: (id: string) => void ask(id),
    cancel: (id: string) => void asking.delete(id),
    waiting: (id: string) => asking.has(id),
  };
}
