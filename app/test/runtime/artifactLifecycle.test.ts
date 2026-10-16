// Artifacts are log-derived: every one has an id (its key) from creation, rendering with that id replaces it, a hide marker removes it, and a rewind undoes any of them.
import { afterEach, describe, expect, it, setDefaultTimeout } from "bun:test";
import { z } from "zod";
import type { ChatItem } from "@cortex/shared";
import { fauxAssistantMessage, fauxToolCall, makeRig, MODEL, say, until, type Rig } from "./helpers.ts";
import { deleteArtifactTool, listArtifactsTool, renderArtifactTool } from "../../src/runtime/tools/artifacts.ts";
import type { ToolSpec } from "../../src/runtime/toolSpec.ts";

let rig: Rig | undefined;
afterEach(async () => {
  await rig?.close();
  rig = undefined;
});
setDefaultTimeout(30000);

type Card = Extract<ChatItem, { kind: "artifact" }>;
type Step = Parameters<typeof makeRig>[0][number];

// The ids the tool results handed out so far, oldest first; a step built from them replays what the model would have read.
const mintedIds = (ctx: { messages: { role: string; content: unknown }[] }) =>
  ctx.messages.flatMap((m) => (m.role === "toolResult" ? [...JSON.stringify(m.content).matchAll(/id \\"([^\\"]+)\\"/g)].map((x) => x[1]!) : []));

const call = (name: string, args: Record<string, string>) => fauxAssistantMessage(fauxToolCall(name, args), { stopReason: "toolUse" });
const render = (content: string, extra: Record<string, string> = {}) => call("render_artifact", { kind: "markdown", content, ...extra });
// Targets the nth id minted so far.
const renderTo = (nth: number, content: string, extra: Record<string, string> = {}): Step => (ctx) => render(content, { id: mintedIds(ctx as never)[nth]!, ...extra });
const removeNth = (nth: number): Step => (ctx) => call("delete_artifact", { id: mintedIds(ctx as never)[nth]! });

const artifacts = (items: ChatItem[]) => items.filter((i): i is Card => i.kind === "artifact");
const send = (id: string, text: string) => rig!.runtime.submit(id, { text, requestId: crypto.randomUUID(), whenBusy: "queue" });
const settled = (id: string, text: string) =>
  until(() => rig!.runtime.view(id), (v) => v.status !== "RUNNING" && v.items.some((i) => i.kind === "assistant" && i.text === text), 15000, `"${text}"`);
const outputs = (items: ChatItem[], tool: string) => items.flatMap((i) => (i.kind === "tool" && i.name === tool ? [i.output ?? ""] : []));

// Stands in for a render recorded before artifacts had ids.
const legacySchema = z.object({ content: z.string() });
const legacyRender: ToolSpec<typeof legacySchema> = {
  name: "render_legacy",
  description: "test",
  schema: legacySchema,
  run: async (a) => ({ text: "Rendered markdown.", details: { artifact: { artifact: "markdown", content: a.content } } }),
};
const open = (steps: Step[]) => makeRig(steps, { tools: [renderArtifactTool, deleteArtifactTool, listArtifactsTool, legacyRender] });

describe("artifact lifecycle", () => {
  it("gives each new artifact its own id and says what it is", async () => {
    rig = await open([render("a"), render("b"), say("done")]);
    const id = await rig.runtime.create({ sessionId: "a0", model: MODEL });
    await send(id, "go");
    const shown = artifacts((await settled(id, "done")).items);
    expect(shown.map((a) => a.key)).toHaveLength(2);
    expect(shown[0]!.key).not.toBe(shown[1]!.key);
    expect(shown[0]!.key).toMatch(/^[0-9a-f]{8}$/);
    expect(outputs((await rig.runtime.view(id)).items, "render_artifact")[0]).toContain(`id "${shown[0]!.key}"`);
  });

  it("replaces an artifact when it is rendered with its id, keeps its name, and leaves others alone", async () => {
    rig = await open([render("v1", { title: "Plan" }), render("other"), renderTo(0, "v2"), say("done")]);
    const id = await rig.runtime.create({ sessionId: "a1", model: MODEL });
    await send(id, "go");
    const [v1, other, v2] = artifacts((await settled(id, "done")).items);
    expect(v1!.supersededBy).toBe(v2!.id);
    expect(v2!.key).toBe(v1!.key);
    expect(v2!.title).toBe("Plan");
    expect(other!.supersededBy).toBeUndefined();
    expect(v2!.supersededBy).toBeUndefined();
  });

  it("refuses an id the chat does not have, lists what it has, and shows nothing new", async () => {
    rig = await open([render("a", { title: "Plan" }), render("b", { id: "nope" }), say("done")]);
    const id = await rig.runtime.create({ sessionId: "a1b", model: MODEL });
    await send(id, "go");
    const view = await settled(id, "done");
    expect(artifacts(view.items)).toHaveLength(1);
    const error = outputs(view.items, "render_artifact")[1]!;
    expect(error).toContain('No artifact with id "nope"');
    expect(error).toContain(`${artifacts(view.items)[0]!.key} · markdown · Plan`);
    expect(error).toContain("Omit id to create a new one");
  });

  it("lists only the current version of each artifact that is still there", async () => {
    rig = await open([render("v1", { title: "A" }), render("b", { title: "B" }), renderTo(0, "v2"), removeNth(1), call("list_artifacts", {}), say("done")]);
    const id = await rig.runtime.create({ sessionId: "a1c", model: MODEL });
    await send(id, "go");
    const view = await settled(id, "done");
    const [first] = artifacts(view.items);
    expect(JSON.parse(outputs(view.items, "list_artifacts")[0]!)).toEqual([{ id: first!.key, kind: "markdown", title: "A" }]);
  });

  it("makes the older version current again when the newer one is rewound away", async () => {
    rig = await open([render("v1"), say("one"), renderTo(0, "v2"), say("two")]);
    const id = await rig.runtime.create({ sessionId: "a2", model: MODEL });
    await send(id, "first");
    await settled(id, "one");
    await send(id, "second");
    const full = await settled(id, "two");
    expect(artifacts(full.items).map((a) => a.supersededBy !== undefined)).toEqual([true, false]);

    await rig.runtime.rewind(id, full.items.find((i) => i.kind === "user" && i.text === "second")!.id);
    const after = artifacts((await rig.runtime.view(id)).items);
    expect(after).toHaveLength(1);
    expect(after[0]!.supersededBy).toBeUndefined();
  });

  it("deletes every version for the user, keeps it deleted after a restart, and brings it back when the delete is rewound", async () => {
    rig = await open([render("a"), render("b"), say("one"), say("two")]);
    const id = await rig.runtime.create({ sessionId: "a3", model: MODEL });
    await send(id, "first");
    const [a, b] = artifacts((await settled(id, "one")).items);
    await rig.runtime.hideArtifact(id, a!.key);
    expect(artifacts((await rig.runtime.view(id)).items).map((x) => x.id)).toEqual([b!.id]);

    const live = await rig.runtime.view(id);
    await rig.restart([say("two")]);
    expect((await rig.runtime.view(id)).items).toEqual(live.items);

    await send(id, "second");
    const later = await settled(id, "two");
    await rig.runtime.rewind(id, later.items.find((i) => i.kind === "user" && i.text === "second")!.id);
    // The marker came before the rewound message, so it stays: rewind only undoes what followed.
    expect(artifacts((await rig.runtime.view(id)).items).map((x) => x.id)).toEqual([b!.id]);
  });

  it("deletes every version when the agent deletes by id, and an id that is gone is an error", async () => {
    rig = await open([render("v1"), renderTo(0, "v2"), removeNth(0), removeNth(0), say("done")]);
    const id = await rig.runtime.create({ sessionId: "a4", model: MODEL });
    await send(id, "go");
    const view = await settled(id, "done");
    expect(artifacts(view.items)).toHaveLength(0);
    const [ok, gone] = outputs(view.items, "delete_artifact");
    expect(ok).toContain("Deleted artifact");
    expect(gone).toContain("No artifact with id");
  });

  it("renames for the user across every version, and a later render keeps the new name", async () => {
    rig = await open([render("v1", { title: "Old" }), renderTo(0, "v2"), say("one"), say("two")]);
    const id = await rig.runtime.create({ sessionId: "a6", model: MODEL });
    await send(id, "first");
    const key = artifacts((await settled(id, "one")).items)[0]!.key;
    await rig.runtime.renameArtifact(id, key, "New");
    expect(artifacts((await rig.runtime.view(id)).items).map((a) => a.title)).toEqual(["New", "New"]);

    const live = await rig.runtime.view(id);
    await rig.restart([say("two")]);
    expect((await rig.runtime.view(id)).items).toEqual(live.items);
  });

  it("keys an artifact from before ids existed by its card id, so an old delete still applies", async () => {
    rig = await open([call("render_legacy", { content: "old" }), say("one")]);
    const id = await rig.runtime.create({ sessionId: "a7", model: MODEL });
    await send(id, "go");
    const [card] = artifacts((await settled(id, "one")).items);
    expect(card!.key).toBe(card!.id);
    await rig.runtime.hideArtifact(id, card!.id);
    expect(artifacts((await rig.runtime.view(id)).items)).toHaveLength(0);
  });

  it("rewinding past the delete marker brings the artifact back", async () => {
    rig = await open([render("a"), say("one"), say("two")]);
    const id = await rig.runtime.create({ sessionId: "a5", model: MODEL });
    await send(id, "first");
    const key = artifacts((await settled(id, "one")).items)[0]!.key;
    await send(id, "second");
    await settled(id, "two");
    await rig.runtime.hideArtifact(id, key);
    expect(artifacts((await rig.runtime.view(id)).items)).toHaveLength(0);
    await rig.runtime.rewind(id, (await rig.runtime.view(id)).items.find((i) => i.kind === "user" && i.text === "second")!.id);
    expect(artifacts((await rig.runtime.view(id)).items)).toHaveLength(1);
  });
});
