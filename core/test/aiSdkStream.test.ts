// The OpenAI-compatible adapter's chat: a run's system text reaches the server as its first message, which the SDK refuses inside `messages`.
import { afterAll, expect, test } from "bun:test";
import { aiSdk } from "../src/adapters/aiSdk/index.ts";

let sent: { messages: { role: string; content: unknown }[] } | null = null;
const chunk = (o: object) => `data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", created: 1, model: "m", ...o })}\n\n`;
const server = Bun.serve({
  port: 0,
  async fetch(req) {
    sent = (await req.json()) as typeof sent;
    const body =
      chunk({ choices: [{ index: 0, delta: { role: "assistant", content: "hi" }, finish_reason: null }] }) + chunk({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] }) + "data: [DONE]\n\n";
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
  for await (const c of aiSdk({ url: `http://localhost:${server.port}` }).stream({ model: "m", messages, tools: [], signal: AbortSignal.timeout(5000) })) out.push(c);
  expect(out).toContainEqual({ type: "text", delta: "hi" });
  expect(sent?.messages[0]).toEqual({ role: "system", content: "Be brief." });
  expect(sent?.messages[1]).toMatchObject({ role: "user" });
});
