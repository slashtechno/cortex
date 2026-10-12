import { afterEach, describe, expect, it, setDefaultTimeout } from "bun:test";
import { callBash, fauxAssistantMessage, makeRig, MODEL, say, until, type Rig } from "./helpers.ts";
import { tagSource } from "@cortex/shared";
import { planRewind } from "../../src/runtime/piDurable/rewind.ts";
import { ConversationBusy, RewindRefused } from "../../src/runtime/port.ts";

let rig: Rig | undefined;
afterEach(async () => {
  await rig?.close();
  rig = undefined;
});

// A scripted reply that also records what the model was shown.
function reply(text: string, seen: string[][]) {
  return (context: { messages: { role: string; content: unknown }[] }) => {
    seen.push(context.messages.map((m) => `${m.role}:${typeof m.content === "string" ? m.content : JSON.stringify(m.content)}`));
    return fauxAssistantMessage(text);
  };
}

const settled = (r: Rig, id: string) =>
  until(
    () => r.runtime.view(id),
    (v) => v.status !== "RUNNING" && v.items.some((i) => i.kind === "assistant" || i.kind === "error"),
    15000,
    "the run to settle"
  );
const send = (r: Rig, id: string, text: string) => r.runtime.submit(id, { text, requestId: crypto.randomUUID(), whenBusy: "queue" });
const texts = (v: { items: { kind: string; text?: string }[] }, kind: string) => v.items.filter((i) => i.kind === kind).map((i) => i.text);
const userId = (v: { items: { kind: string; id: string; text?: string }[] }, text: string) => v.items.find((i) => i.kind === "user" && i.text === text)!.id;

describe("rewind", () => {
  setDefaultTimeout(30000);
  it("forgets a message and everything after it, for the model and the view, and survives a restart", async () => {
    const seen: string[][] = [];
    rig = await makeRig([say("A"), callBash("echo hi"), say("B"), reply("C", seen) as never]);
    const id = await rig.runtime.create({ sessionId: "r1", model: MODEL });
    await send(rig, id, "one");
    await settled(rig, id);
    await send(rig, id, "two");
    const before = await until(() => rig!.runtime.view(id), (v) => v.items.some((i) => i.kind === "assistant" && i.text === "B"), 15000, "second turn");

    expect(await rig.runtime.rewind(id, userId(before, "two"))).toBe(id);
    const mid = await rig.runtime.view(id);
    expect(texts(mid, "user")).toEqual(["one"]);
    expect(mid.items.some((i) => i.kind === "tool")).toBe(false);
    expect(mid.status).toBe("FINISHED");

    await send(rig, id, "two, edited");
    const after = await settled(rig, id);
    await until(() => rig!.runtime.view(id), (v) => v.items.some((i) => i.kind === "assistant" && i.text === "C"), 15000, "the edited turn");
    expect(texts(after, "user")).toEqual(["one", "two, edited"]);
    expect(seen.at(-1)!.join("|")).not.toContain("echo hi");
    expect(seen.at(-1)!.join("|")).not.toContain("two\"");
    expect(seen.at(-1)!.some((m) => m.startsWith("user:") && m.includes("two, edited"))).toBe(true);
    expect(seen.at(-1)!.some((m) => m.includes("A"))).toBe(true);

    const live = await rig.runtime.view(id);
    await rig.restart([]);
    expect((await rig.runtime.view(id)).items).toEqual(live.items);
  });

  it("rewinds to the first message and leaves an empty chat", async () => {
    rig = await makeRig([say("A")]);
    const id = await rig.runtime.create({ sessionId: "r2", model: MODEL });
    await send(rig, id, "first");
    const v = await settled(rig, id);
    await rig.runtime.rewind(id, userId(v, "first"));
    const empty = await rig.runtime.view(id);
    expect(empty.items).toEqual([]);
    expect(empty.status).toBe("IDLE");
  });

  it("retries a run that failed", async () => {
    rig = await makeRig([fauxAssistantMessage("", { stopReason: "error", errorMessage: "model is down" }), say("fine now")]);
    const id = await rig.runtime.create({ sessionId: "r3", model: MODEL });
    await send(rig, id, "hello");
    const failed = await until(() => rig!.runtime.view(id), (x) => x.status === "ERROR", 20000, "ERROR");
    await rig.runtime.rewind(id, userId(failed, "hello"));
    await send(rig, id, "hello");
    const ok = await until(() => rig!.runtime.view(id), (x) => x.items.some((i) => i.kind === "assistant"), 15000, "the retry");
    expect(ok.items.some((i) => i.kind === "error")).toBe(false);
    expect(texts(ok, "user")).toEqual(["hello"]);
  });

  it("can rewind the same chat again", async () => {
    rig = await makeRig([say("A"), say("B"), say("C")]);
    const id = await rig.runtime.create({ sessionId: "r4", model: MODEL });
    await send(rig, id, "one");
    await settled(rig, id);
    await send(rig, id, "two");
    let v = await until(() => rig!.runtime.view(id), (x) => x.items.some((i) => i.kind === "assistant" && i.text === "B"), 15000, "B");
    await rig.runtime.rewind(id, userId(v, "two"));
    await send(rig, id, "two again");
    v = await until(() => rig!.runtime.view(id), (x) => x.items.some((i) => i.kind === "assistant" && i.text === "C"), 15000, "C");
    await rig.runtime.rewind(id, userId(v, "one"));
    expect((await rig.runtime.view(id)).items).toEqual([]);
  });

  it("refuses what it cannot rewind", async () => {
    rig = await makeRig([say("A"), callBash("sleep 2"), say("done")]);
    const id = await rig.runtime.create({ sessionId: "r5", model: MODEL });
    await send(rig, id, "one");
    const v = await settled(rig, id);
    await expect(rig.runtime.rewind(id, "999999")).rejects.toMatchObject({ name: "RewindRefused", status: 404 });
    await expect(rig.runtime.rewind(id, v.items.find((i) => i.kind === "assistant")!.id)).rejects.toBeInstanceOf(RewindRefused);

    await send(rig, id, "slow");
    await until(() => rig!.runtime.view(id), (x) => x.status === "RUNNING");
    await expect(rig.runtime.rewind(id, userId(v, "one"))).rejects.toBeInstanceOf(ConversationBusy);
    await settled(rig, id);
  });

  it("refuses a message from before a compaction", () => {
    const user = (id: number) => ({ id, kind: "pi.user", model: [{ role: "user", content: `m${id}` }] });
    const entries = [user(1), { id: 2, kind: "pi.assistant" }, { id: 3, kind: "pi.compaction" }, user(4), { id: 5, kind: "pi.assistant" }] as never;
    expect(() => planRewind(entries, "1")).toThrow(RewindRefused);
    expect(planRewind(entries, "4").map((e) => Number(e.id))).toEqual([4, 5]);
  });

  it("only rewinds to the user's own messages", () => {
    const entries = [{ id: 1, kind: "pi.user", model: [{ role: "user", content: tagSource("system", "a note") }] }] as never;
    expect(() => planRewind(entries, "1")).toThrow("Only your own messages");
  });

  it("clears approvals that belonged to the discarded turns", async () => {
    rig = await makeRig([callBash("echo ran >> approved.log"), say("waiting"), say("understood")]);
    rig.setVerdict(() => ({ run: false, reason: "Strict mode asks before every shell command." }));
    const id = await rig.runtime.create({ sessionId: "r7", model: MODEL });
    await send(rig, id, "do it");
    const waiting = await until(() => rig!.runtime.view(id), (v) => v.status === "WAITING_FOR_CONFIRMATION", 15000, "waiting");
    await expect(rig.runtime.rewind(id, userId(waiting, "do it"))).rejects.toBeInstanceOf(ConversationBusy);
    const approval = waiting.items.find((i) => i.kind === "approval") as { approvalId: string };
    await rig.runtime.decide(id, approval.approvalId, "reject");
    const done = await until(() => rig!.runtime.view(id), (v) => v.status !== "RUNNING" && v.status !== "WAITING_FOR_CONFIRMATION" && v.items.some((i) => i.kind === "assistant"), 15000, "settled");
    await rig.runtime.rewind(id, userId(done, "do it"));
    const v = await rig.runtime.view(id);
    expect(v.items).toEqual([]);
    expect(v.status).toBe("IDLE");
  });
});
