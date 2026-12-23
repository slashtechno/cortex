// Images reach a vision model as image parts, read from the task's folder at request time; the log names them only.
import { expect, test } from "bun:test";
import { aiSdk, toModelMessages } from "../src/adapters/aiSdk/index.ts";
import { toOllamaMessages } from "../src/adapters/ollama/index.ts";
import type { TaskEvent } from "@cortex/shared";
import { compact } from "../src/loop/index.ts";
import { attachedImages, toMessages } from "../src/loop/context.ts";
import { TOO_LARGE } from "../src/ports/model.ts";
import { shownImage } from "../src/tools/image.ts";
import { rig, sent, settled } from "./helpers.ts";

const DOT = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
const png = (w: number, h: number) => new Bun.Image(DOT).resize(w, h).png().bytes() as Promise<Uint8Array<ArrayBuffer>>;
const VISION = [{ id: "fake", capabilities: ["completion", "tools", "vision"] }];

function setup(replies: Parameters<typeof rig>[0], vision: boolean) {
  const r = rig(replies);
  if (vision) r.model.info = VISION;
  const task = r.store.createTask({ model: "fake" });
  return { r, task, folder: `projects/home/${task.id}` };
}

const lastUser = (r: ReturnType<typeof rig>) => sent(r.model.requests.at(-1)!).findLast((m) => m.role === "user");
const base64 = (b: Uint8Array) => Buffer.from(b).toString("base64");

test("an attached image reaches a vision model scaled to fit, and the log holds only its name", async () => {
  const { r, task, folder } = setup([{ text: "a red dot" }], true);
  const big = await png(3000, 1500);
  r.box.blobs.set(`${folder}/shot.png`, big);
  r.tasks.submit(task.id, { text: "What is this?\n\nAttached in the working folder: shot.png", requestId: crypto.randomUUID(), attachments: ["shot.png"] });
  await settled(r.store, task.id);
  const m = lastUser(r);
  if (m?.role !== "user") throw new Error("no user message");
  expect(m.images).toHaveLength(1);
  expect(m.images![0]).toMatchObject({ name: "shot.png", path: "shot.png", mime: "image/png" });
  expect(await new Bun.Image(m.images![0]!.data!).metadata()).toMatchObject({ width: 1568, height: 784 });
  const log = JSON.stringify(r.store.events(task.id));
  expect(log).toContain('"attachments":["shot.png"]');
  expect(log).not.toContain(base64(big).slice(0, 40));
  expect(log).not.toContain(base64(m.images![0]!.data!).slice(0, 40));
  r.close();
});

test("editing a message keeps the files sent with it", async () => {
  const { r, task } = setup([{ text: "one" }, { text: "two" }], false);
  r.tasks.submit(task.id, { text: "Look", requestId: crypto.randomUUID(), attachments: ["a.png"] });
  await settled(r.store, task.id);
  const seq = r.store.events(task.id).find((e) => e.type === "message.user")!.seq;
  await r.runner.retry(task.id, seq, "Look closer", crypto.randomUUID());
  await settled(r.store, task.id);
  expect(r.store.events(task.id).find((e) => e.type === "message.user")?.data).toMatchObject({ text: "Look closer", attachments: ["a.png"] });
  r.close();
});

test("read shows an image to a vision model after the step's results, and names it to one without vision", async () => {
  for (const vision of [true, false]) {
    const { r, task, folder } = setup([{ text: "", calls: [{ tool: "read", args: { path: "pics/cat.png" } }] }, { text: "a cat" }], vision);
    r.box.blobs.set(`${folder}/pics/cat.png`, await png(40, 20));
    r.send(task.id, "Look at pics/cat.png");
    await settled(r.store, task.id);
    const finished = r.store.events(task.id).find((e) => e.type === "tool.finished");
    expect(finished?.data).toMatchObject({ ok: true, output: "An image (PNG, 40×20).", image: "pics/cat.png" });
    const messages = r.model.requests[1]!.messages;
    const i = messages.findIndex((m) => m.role === "tool");
    const after = messages[i + 1];
    if (after?.role !== "user") throw new Error("no image message after the result");
    if (vision) {
      expect(after.images?.[0]).toMatchObject({ name: "cat.png", path: "pics/cat.png", mime: "image/png" });
      expect(after.images![0]!.data!.length).toBeGreaterThan(0);
    } else {
      expect(after.images).toBeUndefined();
      expect(after.text).toContain("[image: cat.png. Not shown: this model cannot view images. Say so, and that choosing a vision model for the task lets it be looked at.]");
    }
    r.close();
  }
});

test("an image that is gone or not an image becomes a line, and a binary file stays binary", async () => {
  const { r, task, folder } = setup([{ text: "", calls: [{ tool: "read", args: { path: "blob.png" } }] }, { text: "ok" }], true);
  r.box.blobs.set(`${folder}/blob.png`, new Uint8Array([0, 1, 2, 3]));
  r.tasks.submit(task.id, { text: "see gone.png", requestId: crypto.randomUUID(), attachments: ["gone.png", "notes.txt"] });
  await settled(r.store, task.id);
  const first = sent(r.model.requests[0]!).findLast((m) => m.role === "user");
  expect(first).toEqual({ role: "user", text: expect.stringMatching(/\n\[image: gone\.png could not be read: .*gone\.png does not exist\.\]$/) });
  expect(r.store.events(task.id).find((e) => e.type === "tool.finished")?.data).toMatchObject({ ok: false, output: "blob.png is a binary file (4 bytes)." });
  r.close();
});

test("an image stays attached into the next turn, and compaction names it in the summary", async () => {
  const { r, task, folder } = setup([{ text: "seen" }, { text: "- looked at a shot" }, { text: "next" }], true);
  r.box.blobs.set(`${folder}/shot.png`, await png(10, 10));
  r.tasks.submit(task.id, { text: "Look", requestId: crypto.randomUUID(), attachments: ["shot.png"] });
  await settled(r.store, task.id);
  r.send(task.id, "And now?");
  await settled(r.store, task.id);
  expect(r.model.requests[1]!.messages.some((m) => m.role === "user" && m.images?.length)).toBe(true);
  const summaryRequest =
    (await compact(
      { store: r.store, background: () => ({ provider: r.model, model: "fake" }), clockNow: () => "now", backgroundWindow: (t) => r.models.backgroundWindow(t), limits: () => r.settings.get() },
      task.id,
      new AbortController().signal,
    ),
    r.model.requests.at(-1)!);
  expect(summaryRequest.messages.some((m) => m.role === "user" && !m.images && m.text.includes("shot.png"))).toBe(true);
  const ctx = r.store.events(task.id).findLast((e) => e.type === "context.set");
  expect(ctx?.type === "context.set" && ctx.data.summary).toContain("read one to view it again): shot.png");
  r.close();
});

test("both adapters send a step's reasoning back, so a model keeps what it found between tool calls", async () => {
  const ev = (seq: number, type: string, data: unknown) => ({ seq, at: 0, type, data }) as TaskEvent;
  const messages = toMessages([
    ev(1, "message.assistant", { runId: "r", text: "", thinking: "Slide 2 is fine.", toolCalls: [{ callId: "c", tool: "read", args: {} }], usage: { input: 0, cached: 0, output: 0 } }),
    ev(2, "tool.finished", { callId: "c", ok: true, output: "ok" }),
  ]);
  expect(toOllamaMessages(messages)[0]).toMatchObject({ role: "assistant", thinking: "Slide 2 is fine." });
  expect(toModelMessages(messages).messages[0]?.content).toContainEqual({ type: "reasoning", text: "Slide 2 is fine." });
});

test("the OpenAI-compatible adapter sends image_url data URLs and Ollama sends images", async () => {
  const data = await png(2, 2);
  const messages = [{ role: "user" as const, text: "what?", images: [{ name: "a.png", path: "a.png", mime: "image/png", data }] }];
  expect(toOllamaMessages(messages)).toEqual([{ role: "user", content: "what?", images: [data] }]);

  let body: { messages: { role: string; content: unknown }[] } | undefined;
  const real = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    body = JSON.parse(String(init?.body));
    const chunk = { id: "1", created: 0, model: "m", choices: [{ index: 0, delta: { role: "assistant", content: "a dot" }, finish_reason: "stop" }] };
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
  }) as typeof fetch;
  try {
    const stream = aiSdk({ url: "http://openai.test/v1" }).stream({ model: "m", messages, tools: [], signal: new AbortController().signal });
    for await (const _ of stream);
  } finally {
    globalThis.fetch = real;
  }
  expect(body?.messages[0]?.content).toEqual([
    { type: "text", text: "what?" },
    { type: "image_url", image_url: { url: `data:image/png;base64,${base64(data)}` } },
  ]);
});

const ev = (seq: number, type: string, data: object) => ({ seq, at: 0, type, data }) as unknown as TaskEvent;
/** Steps that each read one image, from seq 2 on. */
const reads = (paths: string[]) =>
  paths.flatMap((image, i) => [
    ev(2 + i * 2, "message.assistant", { text: "", toolCalls: [{ callId: `c${i}`, tool: "read", args: {} }], readSeq: 1 + i * 2 }),
    ev(3 + i * 2, "tool.finished", { callId: `c${i}`, ok: true, output: "", image }),
  ]);
const shownIn = (events: TaskEvent[]) => toMessages(events).flatMap((m) => (m.role === "user" ? (m.images ?? []).map((i) => i.path) : []));

test("pages read one step at a time are all still attached when the reply is written", () => {
  expect(shownIn([ev(1, "message.user", { text: "go" }), ...reads(["1.png", "2.png", "3.png"])])).toEqual(["1.png", "2.png", "3.png"]);
});

test("a task that reads many images sends the latest few, with the user's own for the turn", () => {
  const events = [ev(1, "message.user", { text: "go", attachments: ["bug.png"] }), ...reads(Array.from({ length: 20 }, (_, i) => `${i}.png`))];
  const shown = shownIn(events);
  expect(shown[0]).toBe("bug.png");
  expect(shown.at(-1)).toBe("19.png");
  expect(shown.length).toBeLessThan(10);
  expect(attachedImages(events)).toBe(shown.length);
});

test("a file read again after it changed is attached once, at the latest read", () => {
  expect(shownIn([ev(1, "message.user", { text: "go" }), ...reads(["page.png", "other.png", "page.png"])])).toEqual(["other.png", "page.png"]);
});

test("a server's 413 sends the step once more with its images named, and says so in the task", async () => {
  const { r, task, folder } = setup([{ text: "", calls: [{ tool: "read", args: { path: "a.png" } }] }, { text: "", error: `${TOO_LARGE} body too big`, status: 413 }, { text: "done" }], true);
  r.box.blobs.set(`${folder}/a.png`, await png(10, 10));
  r.send(task.id, "Look at a.png");
  const v = await settled(r.store, task.id);
  expect(r.store.events(task.id).some((e) => e.type === "notice" && e.data.oversize)).toBe(true);
  const last = r.model.requests.at(-1)!.messages;
  expect(last.some((m) => m.role === "user" && m.images?.length)).toBe(false);
  expect(last.some((m) => m.text.includes(shownImage("a.png")))).toBe(true);
  expect(v.items.findLast((i) => i.kind === "assistant")).toMatchObject({ text: "done" });
  r.close();
});
