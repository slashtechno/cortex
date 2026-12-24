// The OpenAI-compatible adapter's chat: a run's system text reaches the server as its first message, which the SDK refuses inside `messages`.
import { afterAll, expect, test } from "bun:test";
import { aiSdk } from "../src/adapters/aiSdk/index.ts";
import { toOllamaMessages } from "../src/adapters/ollama/index.ts";

let refuse: ((body: string) => string | null) | null = null;
let sent: { messages: { role: string; content: unknown }[] } | null = null;
const chunk = (o: object) => `data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", created: 1, model: "m", ...o })}\n\n`;
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(req) {
    const raw = await req.text();
    const error = refuse?.(raw);
    if (error) return Response.json({ error: { message: error } }, { status: 400 });
    sent = JSON.parse(raw) as typeof sent;
    const body = `${chunk({ choices: [{ index: 0, delta: { role: "assistant", content: "hi" }, finish_reason: null }] }) + chunk({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}data: [DONE]\n\n`;
    return new Response(body, { headers: { "content-type": "text/event-stream" } });
  },
});
afterAll(() => server.stop(true));

test("a run with system text streams, and the server gets that text first", async () => {
  const out: unknown[] = [];
  const messages = [
    { role: "system" as const, text: "Be brief." },
    { role: "user" as const, text: "Hello" },
  ];
  for await (const c of aiSdk({ url: `http://127.0.0.1:${server.port}` }).stream({ model: "m", messages, tools: [], signal: AbortSignal.timeout(5000) })) out.push(c);
  expect(out).toContainEqual({ type: "text", delta: "hi" });
  expect(sent?.messages[0]).toEqual({ role: "system", content: "Be brief." });
  expect(sent?.messages[1]).toMatchObject({ role: "user" });
});

test("a step's reasoning is sent back; a server that refuses the field is asked without it, once a run, and a context-length refusal stays one", async () => {
  const messages = [
    { role: "user" as const, text: "Hello" },
    { role: "assistant" as const, text: "Hi", thinking: "Greet.", toolCalls: [] },
    { role: "user" as const, text: "Again" },
  ];
  const start = () => {
    const model = aiSdk({ url: `http://127.0.0.1:${server.port}` });
    return () => Array.fromAsync(model.stream({ model: "m", messages, tools: [], signal: AbortSignal.timeout(5000) }));
  };
  await start()();
  expect(sent?.messages[1]).toMatchObject({ role: "assistant", reasoning_content: "Greet." });
  expect(toOllamaMessages(messages)[1]).toMatchObject({ role: "assistant", thinking: "Greet." });

  let refusals = 0;
  refuse = (body) => (body.includes("reasoning_content") ? (refusals++, "Unknown field: reasoning_content") : null);
  const step = start();
  expect(await step()).toContainEqual({ type: "text", delta: "hi" });
  await step();
  expect(refusals).toBe(1);

  refuse = (body) => (body.includes("reasoning_content") ? "Unknown field: reasoning_content" : "maximum context length exceeded");
  await expect(start()()).rejects.toThrow("maximum context length exceeded");
});
