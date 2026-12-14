// Structured answers (titles, the noticing pass) through each adapter: Ollama's format and answer tool, an OpenAI-compatible server's JSON Schema.
import { expect, test } from "bun:test";
import { z } from "zod";
import { aiSdk } from "../src/adapters/aiSdk/index.ts";
import { ollama } from "../src/adapters/ollama/index.ts";
import { jsonSchemaOf } from "../src/ports/model.ts";

test("Ollama gets the format and the answer tool together, the format alone for a model without tools; an unusable answer gets one repair", async () => {
  let replies: object[] = [];
  let showFails = false;
  const shows: string[] = [];
  const sent: { tools?: unknown[]; format?: unknown; messages: { role: string; content: string; tool_calls?: unknown[]; tool_name?: string }[] }[] = [];
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      const body = (await req.json()) as { model: string } & (typeof sent)[number];
      if (new URL(req.url).pathname === "/api/show") {
        shows.push(body.model);
        if (showFails) return Response.json({ error: "down" }, { status: 500 });
        return Response.json({ capabilities: body.model === "ocr" ? ["completion", "vision"] : ["completion", "tools"] });
      }
      sent.push(body);
      const message = replies.length > 1 ? replies.shift()! : replies[0]!;
      return Response.json({ model: body.model, created_at: new Date().toISOString(), message: { role: "assistant", content: "", ...message }, done: true, done_reason: "stop" });
    },
  });
  const schema = z.object({ title: z.string() });
  const provider = ollama({ url: `http://localhost:${server.port}` });
  const ask = (model = "m") => provider.object({ model, prompt: "Title?", schema, signal: AbortSignal.timeout(5000) });
  const answerTool = [{ type: "function", function: { name: "answer", description: "Give the answer.", parameters: jsonSchemaOf(schema) } }];
  const toolCall = (args: object) => ({ tool_calls: [{ function: { name: "answer", arguments: args } }] });
  const asking = async (model: string, ...r: object[]) => ((replies = r), (sent.length = 0), await ask(model));
  try {
    expect(await asking("m", toolCall({ title: "Test chat" }))).toEqual({ title: "Test chat" });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ format: jsonSchemaOf(schema), tools: answerTool });
    // No window set: no num_ctx, so the server's own applies.
    expect(sent[0]).not.toHaveProperty("options.num_ctx");
    expect(await asking("m", { content: '```json\n{"title":"Fenced"}\n```' })).toEqual({ title: "Fenced" });
    // One lookup per model.
    expect(shows).toEqual(["m"]);

    // Prose, then the tool: the repair carries the reply and why it failed.
    expect(await asking("m", { content: "Test chat" }, toolCall({ title: "Fixed" }))).toEqual({ title: "Fixed" });
    expect(sent).toHaveLength(2);
    expect(sent[1]!.messages.slice(-2)).toMatchObject([
      { role: "assistant", content: "Test chat" },
      { role: "user", content: expect.stringContaining("the model answered in prose, not JSON") },
    ]);
    await expect(asking("m", { content: "Test chat" })).rejects.toThrow("prose");
    expect(sent).toHaveLength(2);

    // A call that misfits the schema gets its error as the tool's result.
    expect(await asking("m", toolCall({ title: 3 }), toolCall({ title: "Three" }))).toEqual({ title: "Three" });
    expect(sent[1]!.messages.slice(-2)).toMatchObject([
      { role: "assistant", tool_calls: [{ function: { name: "answer", arguments: { title: 3 } } }] },
      { role: "tool", tool_name: "answer", content: expect.stringContaining("does not fit its schema") },
    ]);
    await expect(asking("m", toolCall({ title: 3 }))).rejects.toThrow("schema");

    // Without tools: the format alone, in the repair too.
    expect(await asking("ocr", { content: "Scan" }, { content: '{"title":"Scan"}' })).toEqual({ title: "Scan" });
    expect(sent.map((b) => b.tools)).toEqual([undefined, undefined]);
    expect(sent[1]!.messages.at(-1)).toMatchObject({ role: "user", content: expect.stringContaining("prose") });

    // A failed lookup offers the tool and is asked again next time.
    showFails = true;
    await asking("new", toolCall({ title: "New" }));
    expect(sent[0]!.tools).toEqual(answerTool);
    showFails = false;
    await asking("new", toolCall({ title: "New" }));
    expect(shows.filter((m) => m === "new")).toHaveLength(2);
  } finally {
    await server.stop(true);
  }
});

test("an OpenAI-compatible server answers through JSON Schema output; a fenced reply is read, and one that misfits the schema fails", async () => {
  const bodies: { response_format?: { type: string; json_schema?: { schema: unknown } } }[] = [];
  let content = "";
  const real = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    return Response.json({
      id: "1",
      created: 0,
      model: "m",
      choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
      usage: { prompt_tokens: 9, completion_tokens: 3 },
    });
  }) as typeof fetch;
  const schema = z.object({ title: z.string() });
  const ask = () => aiSdk({ url: "http://openai.test/v1", apiKey: "k" }).object({ model: "m", prompt: "Title?", schema, signal: AbortSignal.timeout(5000) });
  try {
    content = JSON.stringify({ title: "Plain" });
    expect(await ask()).toEqual({ title: "Plain" });
    expect(bodies[0]!.response_format?.type).toBe("json_schema");
    expect(bodies[0]!.response_format?.json_schema?.schema).toMatchObject({ required: ["title"] });
    content = `\`\`\`json\n${JSON.stringify({ title: "Fenced" })}\n\`\`\``;
    expect(await ask()).toEqual({ title: "Fenced" });
    for (const bad of ["Looks fine.", JSON.stringify({ title: 3 })]) await expect(((content = bad), ask())).rejects.toThrow();
  } finally {
    globalThis.fetch = real;
  }
});
