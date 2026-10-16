// The tool list is rebuilt when it changes, and a chat that already exists sees the change on its next message.
import { afterEach, expect, it, setDefaultTimeout } from "bun:test";
import { z } from "zod";
import { fauxAssistantMessage, makeRig, MODEL, until, type Rig } from "./helpers.ts";
import type { ToolSpec } from "../../src/runtime/toolSpec.ts";

let rig: Rig | undefined;
afterEach(async () => {
  await rig?.close();
  rig = undefined;
});
setDefaultTimeout(30000);

const tool = (name: string, description = name): ToolSpec => ({ name, description, schema: z.object({}), run: async () => ({ text: "ok" }) });

it("a chat created before a tool existed offers it on its next message, and drops it when it is gone", async () => {
  let list = [tool("alpha")];
  const seen: string[][] = [];
  // Replaying the system messages yields the tool set the model was offered.
  const peek = (ctx: { messages: { role: string; toolsAdded?: { name: string; description: string }[]; toolsRemoved?: { name: string }[] }[] }) => {
    const offered = new Map<string, string>();
    for (const m of ctx.messages) {
      if (m.role !== "system") continue;
      for (const t of m.toolsRemoved ?? []) offered.delete(t.name);
      for (const t of m.toolsAdded ?? []) offered.set(t.name, t.description);
    }
    seen.push([...offered].map(([n, d]) => `${n}:${d}`));
    return fauxAssistantMessage("done");
  };
  rig = await makeRig([peek as never, peek as never, peek as never, peek as never], { tools: () => list });
  const id = await rig.runtime.create({ sessionId: "r1", model: MODEL });
  const send = async (text: string, replies: number) => {
    await rig!.runtime.submit(id, { text, requestId: crypto.randomUUID(), whenBusy: "queue" });
    await until(() => rig!.runtime.view(id), (v) => v.status !== "RUNNING" && v.items.filter((i) => i.kind === "assistant").length === replies, 15000, text);
  };
  await send("one", 1);
  list = [tool("alpha"), tool("exa", "exa (web search)")];
  await send("two", 2);
  list = [tool("alpha"), tool("exa", "exa (web search, edited)")];
  await send("three", 3);
  list = [tool("alpha")];
  await send("four", 4);
  const names = (i: number) => seen[i]!.map((t) => t.split(":")[0]);
  expect(names(0)).toContain("alpha");
  expect(names(0)).not.toContain("exa");
  expect(names(1)).toContain("exa");
  expect(seen[2]).toContain("exa:exa (web search, edited)");
  expect(names(3)).not.toContain("exa");
  expect(names(3)).toContain("alpha");
});
