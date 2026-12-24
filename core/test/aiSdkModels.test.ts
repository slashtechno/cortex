// The OpenAI-compatible adapter's model list: capabilities only when the server reports them.
import { afterAll, expect, test } from "bun:test";
import { aiSdk } from "../src/adapters/aiSdk/index.ts";

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: () =>
    Response.json({
      data: [
        { id: "plain" },
        { id: "half", architecture: { input_modalities: ["text", "image"] } },
        { id: "full", architecture: { input_modalities: ["text", "image", "audio"] }, supported_parameters: ["tools", "reasoning", "temperature"] },
        { id: "chat-only", architecture: { input_modalities: ["text"] }, supported_parameters: ["temperature"] },
      ],
    }),
});
afterAll(() => server.stop(true));

test("OpenRouter's fields become capabilities; a model without them reports none", async () => {
  const list = await aiSdk({ url: `http://127.0.0.1:${server.port}` }).list();
  expect(list).toEqual([{ id: "chat-only", capabilities: ["completion"] }, { id: "full", capabilities: ["completion", "tools", "vision", "audio", "thinking"] }, { id: "half" }, { id: "plain" }]);
});
