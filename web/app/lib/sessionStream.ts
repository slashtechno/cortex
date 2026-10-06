import type { Event, Session } from "@cortex/shared";
import { API_URL } from "./api.ts";

export type SessionEvent = Event;

export type SnapshotSession = Pick<
  Session,
  "id" | "status" | "provider" | "model" | "reasoningEffort" | "realBrowserEnabled" | "heartbeatEnabled" | "heartbeatIntervalMinutes"
>;

interface SnapshotBody {
  session: SnapshotSession | null;
  events: SessionEvent[];
}

export interface StreamHandlers {
  /** Called for every event from the snapshot and the live stream; the caller dedupes by seq. */
  onEvent(event: SessionEvent): void;
  onSnapshot(session: SnapshotSession | null): void;
  /** Called after a batch of events has been delivered. */
  onBatch(): void;
  onConnected(connected: boolean): void;
}

export interface StreamOptions {
  fetchImpl?: typeof fetch;
  baseUrl?: string;
  /** Delay before reconnect attempt number `attempt` (0-based). */
  backoffMs?: (attempt: number) => number;
  /** Silence after which a stream is treated as dead and reconnected; the server sends a keep-alive when idle. */
  stallMs?: number;
}

const MAX_BACKOFF_MS = 30_000;
const DEFAULT_STALL_MS = 45_000;

export function defaultBackoffMs(attempt: number): number {
  return Math.min(MAX_BACKOFF_MS, 1000 * 2 ** attempt);
}

/** Inserts into an already seq-sorted array; an append except for rare out-of-order frames. */
export function insertSorted(arr: SessionEvent[], event: SessionEvent) {
  let i = arr.length;
  while (i > 0 && arr[i - 1].seq > event.seq) i--;
  arr.splice(i, 0, event);
}

/** Removes what an edit or retry discarded: rows after `afterSeq`, below the history.truncated event's own seq. */
export function dropTruncated(arr: SessionEvent[], seen: Set<number>, afterSeq: number, truncatedSeq: number) {
  for (let i = arr.length - 1; i >= 0; i--) {
    if (arr[i].seq > afterSeq && arr[i].seq < truncatedSeq) {
      seen.delete(arr[i].seq);
      arr.splice(i, 1);
    }
  }
}

/** Parses one SSE frame's `data:` line; null for keep-alives and malformed frames. */
export function parseSseFrame(frame: string): SessionEvent | null {
  const dataLine = frame.split("\n").find((l) => l.startsWith("data:"));
  if (!dataLine) return null;
  try {
    const event = JSON.parse(dataLine.slice(5).trim()) as SessionEvent;
    return typeof event?.seq === "number" && event.payload ? event : null;
  } catch {
    return null;
  }
}

/** Reads an SSE body to its end, delivering each chunk's parsed events as one batch. Throws on read errors (including abort). */
export async function readSseEvents(body: ReadableStream<Uint8Array>, onBatch: (events: SessionEvent[]) => void) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buf += decoder.decode(value, { stream: true });
    const frames = buf.split("\n\n");
    buf = frames.pop() ?? "";
    const events = frames.map(parseSseFrame).filter((e): e is SessionEvent => e !== null);
    onBatch(events);
  }
}

/**
 * Live view and reload must render the same state, so each connection cycle subscribes to the
 * stream first (frames buffered by the caller's dedupe), then fetches the snapshot, then lets the
 * stream continue from the highest seq seen. A failed cycle retries with capped backoff until the
 * returned stop function is called.
 */
export function startSessionStream(sessionId: string, handlers: StreamHandlers, opts: StreamOptions = {}): () => void {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const baseUrl = opts.baseUrl ?? API_URL;
  const backoffMs = opts.backoffMs ?? defaultBackoffMs;
  const stallMs = opts.stallMs ?? DEFAULT_STALL_MS;
  const root = new AbortController();
  let cursor = 0;
  let attempt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const stopped = () => root.signal.aborted;

  let streamUp = false;
  let snapshotOk = false;
  const markHealthy = () => {
    if (streamUp && snapshotOk) attempt = 0;
  };

  async function readStream(since: number, attemptCtl: AbortController) {
    // Any chunk, including a keep-alive, proves the connection is alive; silence aborts this attempt.
    let stallTimer: ReturnType<typeof setTimeout> | undefined;
    const armStallTimer = () => {
      clearTimeout(stallTimer);
      stallTimer = setTimeout(() => attemptCtl.abort(), stallMs);
    };
    armStallTimer();
    try {
      const res = await fetchImpl(`${baseUrl}/api/sessions/${sessionId}/stream?since=${since}`, {
        headers: { Accept: "text/event-stream" },
        credentials: "include",
        signal: attemptCtl.signal,
      });
      if (!res.ok || !res.body) throw new Error(`stream ${res.status}`);
      if (stopped()) return;
      streamUp = true;
      markHealthy();
      handlers.onConnected(true);
      await readSseEvents(res.body, (events) => {
        armStallTimer();
        // A keep-alive carries no events; rebuilding the view for it would repeat every 15 s on every open chat.
        if (stopped() || events.length === 0) return;
        for (const event of events) {
          handlers.onEvent(event);
          cursor = Math.max(cursor, event.seq);
        }
        handlers.onBatch();
      });
    } finally {
      clearTimeout(stallTimer);
    }
  }

  async function readSnapshot(signal: AbortSignal) {
    const res = await fetchImpl(`${baseUrl}/api/sessions/${sessionId}`, { credentials: "include", signal });
    if (!res.ok) throw new Error(`snapshot ${res.status}`);
    const data = (await res.json()) as SnapshotBody;
    if (stopped()) return;
    for (const event of data.events) handlers.onEvent(event);
    handlers.onSnapshot(data.session);
    handlers.onBatch();
    snapshotOk = true;
    markHealthy();
  }

  async function cycle() {
    streamUp = false;
    snapshotOk = false;
    // Own abort scope: a failed snapshot tears down its stream so the retry starts both fresh.
    const attemptCtl = new AbortController();
    const abortAttempt = () => attemptCtl.abort();
    root.signal.addEventListener("abort", abortAttempt, { once: true });
    const stream = readStream(cursor, attemptCtl);
    const snapshot = readSnapshot(attemptCtl.signal).catch((err) => {
      attemptCtl.abort();
      throw err;
    });
    await Promise.allSettled([stream, snapshot]);
    root.signal.removeEventListener("abort", abortAttempt);
    attemptCtl.abort();
    if (stopped()) return;
    handlers.onConnected(false);
    timer = setTimeout(cycle, backoffMs(attempt++));
  }

  cycle();
  return () => {
    root.abort();
    if (timer) clearTimeout(timer);
  };
}
