// A deferred tool is not offered until tool_search finds it, and tool_search is only offered when something is deferred.
import { afterEach, expect, it, setDefaultTimeout } from "bun:test";
import { z } from "zod";
import { getCurrentTools } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, fauxToolCall, makeRig, MODEL, until, type Rig } from "./helpers.ts";
import type { ProfileName } from "@cortex/shared";
import type { ToolSpec } from "../../src/runtime/toolSpec.ts";

let rig: Rig | undefined;
afterEach(async () => {
  await rig?.close();
  rig = undefined;
});
setDefaultTimeout(30000);

const tool = (name: string, extra: Partial<ToolSpec> = {}): ToolSpec => ({ name, description: `${name} forecast`, schema: z.object({}), run: async () => ({ text: "ok" }), ...extra });

async function offeredPerRequest(tools: ToolSpec[], first: ReturnType<typeof fauxAssistantMessage>, profile?: ProfileName | "unreadable"): Promise<string[][]> {
  const seen: string[][] = [];
  // The same replay Cortex's Ollama adapter uses to build each request's tool list.
  const peek = (reply: ReturnType<typeof fauxAssistantMessage>) => (ctx: { messages: never[] }) => {
    seen.push(getCurrentTools(ctx.messages).map((t) => t.name));
    return reply;
  };
  rig = await makeRig([peek(first) as never, peek(fauxAssistantMessage("done")) as never], { tools, profile });
  const id = await rig.runtime.create({ sessionId: "d1", model: MODEL });
  await rig.runtime.submit(id, { text: "weather?", requestId: crypto.randomUUID(), whenBusy: "queue" });
  await until(() => rig!.runtime.view(id), (v) => v.status !== "RUNNING" && v.items.some((i) => i.kind === "assistant"), 15000, "settled");
  return seen;
}

it("offers a deferred tool only after tool_search loads it", async () => {
  const search = fauxAssistantMessage(fauxToolCall("tool_search", { query: "weather" }), { stopReason: "toolUse" });
  const seen = await offeredPerRequest([tool("mcp__w__weather", { defer: "always" })], search);
  expect(seen[0]).toContain("tool_search");
  expect(seen[0]).not.toContain("mcp__w__weather");
  expect(seen[1]).toContain("mcp__w__weather");
});

it("does not offer tool_search when nothing is deferred", async () => {
  const seen = await offeredPerRequest([tool("plain")], fauxAssistantMessage("hi"));
  expect(seen[0]).toContain("plain");
  expect(seen[0]).not.toContain("tool_search");
});

it("names where deferred tools come from in tool_search, so the model knows what to look for", async () => {
  let description = "";
  const peek = (ctx: { messages: never[] }) => {
    description = getCurrentTools(ctx.messages).find((t) => t.name === "tool_search")?.description ?? "";
    return fauxAssistantMessage("hi");
  };
  rig = await makeRig([peek as never], { tools: [tool("mcp__gh__issues", { defer: "always", group: "gh (GitHub)" }), tool("mcp__gh__prs", { defer: "always", group: "gh (GitHub)" })] });
  const id = await rig.runtime.create({ sessionId: "d2", model: MODEL });
  await rig.runtime.submit(id, { text: "hi", requestId: crypto.randomUUID(), whenBusy: "queue" });
  await until(() => rig!.runtime.view(id), (v) => v.status !== "RUNNING" && v.items.some((i) => i.kind === "assistant"), 15000, "settled");
  expect(description).toContain("come from: gh (GitHub).");
});

const onDemandForSmall = tool("mcp__big__lookup", { defer: "small", group: "big" });

it("offers a tool that only small models need deferred up front to other models, without tool_search", async () => {
  const seen = await offeredPerRequest([onDemandForSmall], fauxAssistantMessage("hi"), "default");
  expect(seen[0]).toContain("mcp__big__lookup");
  expect(seen[0]).not.toContain("tool_search");
});

it("still runs when the model's profile cannot be read, with the tool left on demand", async () => {
  const seen = await offeredPerRequest([onDemandForSmall], fauxAssistantMessage("hi"), "unreadable");
  expect(seen[0]).toContain("tool_search");
  expect(seen[0]).not.toContain("mcp__big__lookup");
});

it("counts a tool toward a chat's footprint only when the model is offered it", async () => {
  const toolCount = async (profile: ProfileName) => {
    rig = await makeRig([fauxAssistantMessage("hi")], { tools: [onDemandForSmall, tool("mcp__big__other", { defer: "small", group: "big" })], profile });
    const id = await rig.runtime.create({ sessionId: `f-${profile}`, model: MODEL });
    await rig.runtime.submit(id, { text: "hi", requestId: crypto.randomUUID(), whenBusy: "queue" });
    await until(() => rig!.runtime.view(id), (v) => v.status !== "RUNNING" && v.items.some((i) => i.kind === "assistant"), 15000, "settled");
    return (await rig.runtime.footprint(id)).toolCount;
  };
  const small = await toolCount("small");
  await rig?.close?.();
  expect(await toolCount("default")).toBeGreaterThan(small);
});

it("defers that tool for a small model, which finds it with tool_search", async () => {
  const search = fauxAssistantMessage(fauxToolCall("tool_search", { query: "lookup" }), { stopReason: "toolUse" });
  const seen = await offeredPerRequest([onDemandForSmall], search, "small");
  expect(seen[0]).toContain("tool_search");
  expect(seen[0]).not.toContain("mcp__big__lookup");
  expect(seen[1]).toContain("mcp__big__lookup");
});

it("keeps tool_search for a service the user set to always defer, and still offers the size-deferred tool up front", async () => {
  const seen = await offeredPerRequest([onDemandForSmall, tool("mcp__always__x", { defer: "always" })], fauxAssistantMessage("hi"), "default");
  expect(seen[0]).toContain("tool_search");
  expect(seen[0]).toContain("mcp__big__lookup");
  expect(seen[0]).not.toContain("mcp__always__x");
});
