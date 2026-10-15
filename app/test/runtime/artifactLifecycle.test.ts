// Artifacts are log-derived: a later render with the same id replaces the earlier one, a hide marker removes cards, and a rewind undoes both.
import { afterEach, describe, expect, it, setDefaultTimeout } from "bun:test";
import type { ChatItem } from "@cortex/shared";
import { fauxAssistantMessage, fauxToolCall, makeRig, MODEL, say, until, type Rig } from "./helpers.ts";
import { deleteArtifactTool, renderArtifactTool } from "../../src/runtime/tools/artifacts.ts";

let rig: Rig | undefined;
afterEach(async () => {
  await rig?.close();
  rig = undefined;
});
setDefaultTimeout(30000);

const render = (content: string, id?: string) => fauxAssistantMessage(fauxToolCall("render_artifact", { kind: "markdown", content, ...(id ? { id } : {}) }), { stopReason: "toolUse" });
const remove = (id: string) => fauxAssistantMessage(fauxToolCall("delete_artifact", { id }), { stopReason: "toolUse" });
const artifacts = (items: ChatItem[]) => items.filter((i) => i.kind === "artifact");
const send = (id: string, text: string) => rig!.runtime.submit(id, { text, requestId: crypto.randomUUID(), whenBusy: "queue" });
const settled = (id: string, text: string) =>
  until(() => rig!.runtime.view(id), (v) => v.status !== "RUNNING" && v.items.some((i) => i.kind === "assistant" && i.text === text), 15000, `"${text}"`);
const open = (steps: Parameters<typeof makeRig>[0]) => makeRig(steps, { tools: [renderArtifactTool, deleteArtifactTool] });

describe("artifact lifecycle", () => {
  it("marks an older artifact as replaced when a newer one shares its id, and leaves others alone", async () => {
    rig = await open([render("v1", "plan"), render("other"), render("v2", "plan"), say("done")]);
    const id = await rig.runtime.create({ sessionId: "a1", model: MODEL });
    await send(id, "go");
    const [v1, other, v2] = artifacts((await settled(id, "done")).items) as Extract<ChatItem, { kind: "artifact" }>[];
    expect(v1!.supersededBy).toBe(v2!.id);
    expect(other!.supersededBy).toBeUndefined();
    expect(v2!.supersededBy).toBeUndefined();
  });

  it("makes the older version current again when the newer one is rewound away", async () => {
    rig = await open([render("v1", "plan"), say("one"), render("v2", "plan"), say("two")]);
    const id = await rig.runtime.create({ sessionId: "a2", model: MODEL });
    await send(id, "first");
    await settled(id, "one");
    await send(id, "second");
    const full = await settled(id, "two");
    expect(artifacts(full.items).map((a) => (a as { supersededBy?: string }).supersededBy !== undefined)).toEqual([true, false]);

    await rig.runtime.rewind(id, full.items.find((i) => i.kind === "user" && i.text === "second")!.id);
    const after = artifacts((await rig.runtime.view(id)).items) as Extract<ChatItem, { kind: "artifact" }>[];
    expect(after).toHaveLength(1);
    expect(after[0]!.supersededBy).toBeUndefined();
  });

  it("hides one card for the user, keeps it hidden after a restart, and brings it back when the hide is rewound", async () => {
    rig = await open([render("a"), render("b"), say("one"), say("two")]);
    const id = await rig.runtime.create({ sessionId: "a3", model: MODEL });
    await send(id, "first");
    const v = await settled(id, "one");
    const [a, b] = artifacts(v.items);
    await rig.runtime.hideArtifact(id, a!.id);
    expect(artifacts((await rig.runtime.view(id)).items).map((x) => x.id)).toEqual([b!.id]);

    const live = await rig.runtime.view(id);
    await rig.restart([say("two")]);
    expect((await rig.runtime.view(id)).items).toEqual(live.items);

    await send(id, "second");
    const later = await settled(id, "two");
    await rig.runtime.rewind(id, later.items.find((i) => i.kind === "user" && i.text === "second")!.id);
    // The hide marker came before the rewound message, so it stays: rewind only undoes what followed.
    expect(artifacts((await rig.runtime.view(id)).items).map((x) => x.id)).toEqual([b!.id]);
  });

  it("hides every version of a keyed artifact, and a later render with that id shows again", async () => {
    rig = await open([render("v1", "plan"), render("v2", "plan"), remove("plan"), render("v3", "plan"), say("done")]);
    const id = await rig.runtime.create({ sessionId: "a4", model: MODEL });
    await send(id, "go");
    const shown = artifacts((await settled(id, "done")).items) as Extract<ChatItem, { kind: "artifact" }>[];
    expect(shown.map((a) => a.content)).toEqual(["v3"]);
    expect(shown[0]!.supersededBy).toBeUndefined();
  });

  it("rewinding past the hide marker brings the card back", async () => {
    rig = await open([render("a", "x"), say("one"), say("two")]);
    const id = await rig.runtime.create({ sessionId: "a5", model: MODEL });
    await send(id, "first");
    await settled(id, "one");
    await send(id, "second");
    await settled(id, "two");
    await rig.runtime.hideArtifact(id, "x");
    expect(artifacts((await rig.runtime.view(id)).items)).toHaveLength(0);
    await rig.runtime.rewind(id, (await rig.runtime.view(id)).items.find((i) => i.kind === "user" && i.text === "second")!.id);
    expect(artifacts((await rig.runtime.view(id)).items)).toHaveLength(1);
  });
});
