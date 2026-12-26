// The one live connection per tab: list invalidations always, plus the open task's snapshot, events and deltas.
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { emptyView, replay, windowed, type Delta, type StreamFrame } from "@cortex/shared";
import type { ApiDeps } from "./deps.ts";

// A ping on a quiet stream, so proxies and phones do not drop it as idle.
const PING_MS = 15_000;

/** A page of a thread: the snapshot paints fast, and older pages load as the reader scrolls to them, so nothing is out of reach. */
export const SNAPSHOT_ITEMS = 100;

export function streamRoutes(o: ApiDeps) {
  const { store } = o;
  const app = new Hono();

  const snapshot = (id: string): StreamFrame => {
    const task = store.task(id);
    if (!task) return { type: "gone" };
    return { type: "snapshot", view: { ...windowed(replay(store.events(id), emptyView(task.epoch)), SNAPSHOT_ITEMS), live: o.deltas.get(id) ?? null } };
  };

  app.get("/stream", (c) => {
    const id = c.req.query("task") || null;
    return streamSSE(c, async (sse) => {
      const queue: StreamFrame[] = [];
      let wake = () => {};
      const push = (f: StreamFrame) => (queue.push(f), wake());
      const offEvent = store.onEvent((taskId, event) => {
        push({ type: "changed", resource: "task", id: taskId });
        if (taskId === id) push({ type: "event", epoch: store.task(id)?.epoch ?? 0, event });
      });
      // Edit-and-retry rewrote the log: the client starts again from a snapshot.
      const offReset = store.onReset((taskId) => {
        push({ type: "changed", resource: "task", id: taskId });
        if (taskId === id) push(snapshot(id));
      });
      let there = !!id && !!store.task(id);
      const offChanged = store.onChanged((resource, rid) => {
        push({ type: "changed", resource, id: rid });
        // A deleted project takes its tasks and names only itself.
        if (!there || (resource !== "task" && resource !== "project") || store.task(id!)) return;
        there = false;
        push({ type: "gone" });
      });
      const onDelta = (taskId: string, delta: Delta | null) => taskId === id && push({ type: "delta", delta });
      o.onDelta.add(onDelta);
      if (there) o.push.opened(id!);
      sse.onAbort(() => {
        offEvent();
        offReset();
        offChanged();
        o.onDelta.delete(onDelta);
        wake();
      });
      // The browser hears that the stream is open only with its first byte.
      await sse.writeSSE({ event: "ping", data: "" });
      if (id) await sse.writeSSE({ data: JSON.stringify(snapshot(id)) });
      while (!sse.aborted) {
        if (!queue.length) await Promise.race([new Promise<void>((r) => (wake = r)), sse.sleep(PING_MS)]);
        if (!queue.length && !sse.aborted) await sse.writeSSE({ event: "ping", data: "" });
        // Only the newest delta and one notice per changed resource matter within a batch.
        const batch = queue.splice(0);
        const lastDelta = batch.findLastIndex((f) => f.type === "delta");
        const seen = new Set<string>();
        for (const [i, f] of batch.entries()) {
          if (f.type === "delta" && i !== lastDelta) continue;
          if (f.type === "changed") {
            const key = `${f.resource}:${f.id}`;
            if (seen.has(key)) continue;
            seen.add(key);
          }
          await sse.writeSSE({ data: JSON.stringify(f) });
        }
      }
    });
  });

  return app;
}
