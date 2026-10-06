import { describe, expect, test } from "bun:test";
import {
  defaultBackoffMs,
  dropTruncated,
  insertSorted,
  parseSseFrame,
  readSseEvents,
  startSessionStream,
  type SessionEvent,
  type StreamHandlers,
} from "./sessionStream.ts";

const event = (seq: number): SessionEvent =>
  ({ sessionId: "s", seq, ts: "2026-01-01T00:00:00Z", payload: { type: "assistant.message", text: `m${seq}` } }) as SessionEvent;
const frame = (e: SessionEvent) => `data: ${JSON.stringify(e)}\n\n`;
const enc = new TextEncoder();

function bodyOf(chunks: string[], hold: boolean, signal?: AbortSignal) {
  return new ReadableStream<Uint8Array>({
    start(c) {
      for (const chunk of chunks) c.enqueue(enc.encode(chunk));
      if (!hold) c.close();
      signal?.addEventListener("abort", () => {
        try {
          c.error(new DOMException("aborted", "AbortError"));
        } catch {
          // Already closed.
        }
      });
    },
  });
}

async function waitFor(cond: () => boolean, ms = 1500) {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error("timed out waiting for condition");
    await new Promise((r) => setTimeout(r, 5));
  }
}

describe("insertSorted", () => {
  test("keeps seq order for appends and out-of-order frames", () => {
    const arr: SessionEvent[] = [];
    for (const seq of [1, 2, 5, 3, 4]) insertSorted(arr, event(seq));
    expect(arr.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5]);
  });
});

describe("dropTruncated", () => {
  test("drops rows after afterSeq below the marker, keeps the rest, and frees their seqs for dedupe", () => {
    const arr = [1, 2, 3, 4, 5].map(event);
    const seen = new Set([1, 2, 3, 4, 5]);
    dropTruncated(arr, seen, 2, 6);
    expect(arr.map((e) => e.seq)).toEqual([1, 2]);
    expect([...seen].sort()).toEqual([1, 2]);
  });
  test("leaves rows above the marker alone", () => {
    const arr = [1, 2, 7].map(event);
    const seen = new Set([1, 2, 7]);
    dropTruncated(arr, seen, 1, 6);
    expect(arr.map((e) => e.seq)).toEqual([1, 7]);
  });
});

describe("parseSseFrame", () => {
  test("parses a data frame", () => expect(parseSseFrame(frame(event(3)).trim())?.seq).toBe(3));
  test("ignores keep-alive comments", () => expect(parseSseFrame(": ping")).toBeNull());
  test("skips malformed JSON and payload-less objects", () => {
    expect(parseSseFrame("data: {not json")).toBeNull();
    expect(parseSseFrame('data: {"seq":1}')).toBeNull();
  });
});

describe("readSseEvents", () => {
  test("reassembles a frame split across chunks and skips bad frames", async () => {
    const whole = frame(event(1));
    const batches: number[][] = [];
    await readSseEvents(bodyOf([whole.slice(0, 10), whole.slice(10) + "data: oops\n\n" + frame(event(2))], false), (events) =>
      batches.push(events.map((e) => e.seq))
    );
    expect(batches.flat()).toEqual([1, 2]);
  });
});

describe("defaultBackoffMs", () => {
  test("doubles from one second and caps", () => {
    expect([0, 1, 2, 3].map(defaultBackoffMs)).toEqual([1000, 2000, 4000, 8000]);
    expect(defaultBackoffMs(20)).toBe(30_000);
  });
});

describe("startSessionStream reconnect", () => {
  function recorder() {
    const events: number[] = [];
    const connected: boolean[] = [];
    const handlers: StreamHandlers = {
      onEvent: (e) => events.push(e.seq),
      onSnapshot: () => {},
      onBatch: () => {},
      onConnected: (c) => connected.push(c),
    };
    return { events, connected, handlers };
  }

  test("retries after the network is down and then delivers the snapshot and stream", async () => {
    const { events, connected, handlers } = recorder();
    const urls: string[] = [];
    let call = 0;
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      urls.push(url);
      if (call++ < 2) throw new TypeError("offline");
      if (url.includes("/stream")) return new Response(bodyOf([frame(event(2))], true, init?.signal ?? undefined));
      return new Response(JSON.stringify({ session: null, events: [event(1)] }));
    }) as typeof fetch;

    const stop = startSessionStream("s", handlers, { fetchImpl, baseUrl: "", backoffMs: () => 0 });
    try {
      await waitFor(() => events.includes(1) && events.includes(2));
    } finally {
      stop();
    }
    expect(connected[0]).toBe(false);
    expect(connected).toContain(true);
    expect(urls.filter((u) => u.includes("/stream"))).toHaveLength(2);
  });

  test("a stream that goes silent is torn down and reconnected, resuming from the cursor", async () => {
    const { events, handlers } = recorder();
    const streamUrls: string[] = [];
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/stream")) {
        streamUrls.push(url);
        // First connection delivers one event, then holds open and silent; the second delivers the next.
        const body = streamUrls.length === 1 ? [frame(event(5))] : [frame(event(6))];
        return new Response(bodyOf(body, true, init?.signal ?? undefined));
      }
      return new Response(JSON.stringify({ session: null, events: [] }));
    }) as typeof fetch;

    const stop = startSessionStream("s", handlers, { fetchImpl, baseUrl: "", backoffMs: () => 0, stallMs: 60 });
    try {
      await waitFor(() => events.includes(5) && events.includes(6), 3000);
    } finally {
      stop();
    }
    expect(streamUrls[0]).toContain("since=0");
    expect(streamUrls[1]).toContain("since=5");
  });

  test("a keep-alive comment keeps a quiet stream open", async () => {
    const { events, handlers } = recorder();
    let streamCalls = 0;
    let push: (chunk: string) => void = () => {};
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes("/stream")) {
        streamCalls++;
        const enc2 = new TextEncoder();
        return new Response(
          new ReadableStream<Uint8Array>({
            start(c) {
              push = (chunk) => c.enqueue(enc2.encode(chunk));
              init?.signal?.addEventListener("abort", () => c.error(new DOMException("aborted", "AbortError")));
            },
          })
        );
      }
      return new Response(JSON.stringify({ session: null, events: [] }));
    }) as typeof fetch;

    const stop = startSessionStream("s", handlers, { fetchImpl, baseUrl: "", backoffMs: () => 0, stallMs: 120 });
    try {
      await waitFor(() => streamCalls === 1);
      for (let i = 0; i < 4; i++) {
        await new Promise((r) => setTimeout(r, 60));
        push(": keep-alive\n\n");
      }
      push(frame(event(9)));
      await waitFor(() => events.includes(9));
    } finally {
      stop();
    }
    expect(streamCalls).toBe(1);
  });

  test("a non-ok stream response is retried, not treated as connected", async () => {
    const { events, connected, handlers } = recorder();
    let streamCalls = 0;
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes("/stream")) {
        if (streamCalls++ === 0) return new Response("bad gateway", { status: 502 });
        return new Response(bodyOf([frame(event(7))], true, init?.signal ?? undefined));
      }
      return new Response(JSON.stringify({ session: null, events: [] }));
    }) as typeof fetch;

    const stop = startSessionStream("s", handlers, { fetchImpl, baseUrl: "", backoffMs: () => 0 });
    try {
      await waitFor(() => events.includes(7));
    } finally {
      stop();
    }
    expect(connected[0]).toBe(false);
  });

  test("a non-ok snapshot is retried instead of crashing", async () => {
    const { events, handlers } = recorder();
    let snapshotCalls = 0;
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes("/stream")) return new Response(bodyOf([], true, init?.signal ?? undefined));
      if (snapshotCalls++ === 0) return new Response("{}", { status: 500 });
      return new Response(JSON.stringify({ session: null, events: [event(4)] }));
    }) as typeof fetch;

    const stop = startSessionStream("s", handlers, { fetchImpl, baseUrl: "", backoffMs: () => 0 });
    try {
      await waitFor(() => events.includes(4));
    } finally {
      stop();
    }
  });

  test("resumes the stream from the highest seq seen", async () => {
    const { events, handlers } = recorder();
    const streamUrls: string[] = [];
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/stream")) {
        streamUrls.push(url);
        // First connection delivers seq 5 and ends; the second stays open.
        return new Response(bodyOf(streamUrls.length === 1 ? [frame(event(5))] : [], streamUrls.length > 1, init?.signal ?? undefined));
      }
      return new Response(JSON.stringify({ session: null, events: [] }));
    }) as typeof fetch;

    const stop = startSessionStream("s", handlers, { fetchImpl, baseUrl: "", backoffMs: () => 0 });
    try {
      await waitFor(() => streamUrls.length >= 2);
    } finally {
      stop();
    }
    expect(events).toContain(5);
    expect(streamUrls[1]).toContain("since=5");
  });

  test("stop prevents further reconnects", async () => {
    const { handlers } = recorder();
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      throw new TypeError("offline");
    }) as unknown as typeof fetch;
    const stop = startSessionStream("s", handlers, { fetchImpl, baseUrl: "", backoffMs: () => 5 });
    await waitFor(() => calls >= 2);
    stop();
    const seen = calls;
    await new Promise((r) => setTimeout(r, 50));
    expect(calls).toBe(seen);
  });
});
