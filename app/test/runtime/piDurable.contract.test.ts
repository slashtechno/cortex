import { afterEach, describe, expect, it } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { callBash, makeRig, MODEL, say, until, type Rig } from "./helpers.ts";
import { ConversationBusy } from "../../src/runtime/port.ts";

let rig: Rig | undefined;
afterEach(async () => {
  await rig?.close();
  rig = undefined;
});

const send = (r: Rig, id: string, text: string, requestId: string = crypto.randomUUID(), whenBusy: "steer" | "queue" | "reject" = "queue") =>
  r.runtime.submit(id, { text, requestId, whenBusy });
const finished = (r: Rig, id: string) =>
  until(
    () => r.runtime.view(id),
    (v) => v.status !== "RUNNING" && v.items.some((i) => i.kind === "assistant" || i.kind === "error"),
    15000,
    "the run to settle"
  );

describe("AgentRuntime contract: pi-durable adapter", () => {
  it("answers a message and a reload shows the same view", async () => {
    rig = await makeRig([say("Hello there.")]);
    const id = await rig.runtime.create({ sessionId: "s1", model: MODEL });
    expect((await rig.runtime.view(id)).status).toBe("IDLE");
    await send(rig, id, "hi");
    const live = await finished(rig, id);
    expect(live.status).toBe("FINISHED");
    expect(live.items.map((i) => i.kind)).toEqual(["user", "assistant"]);

    await rig.restart([]);
    const reloaded = await rig.runtime.view(id);
    expect(reloaded.items).toEqual(live.items);
    expect(reloaded.status).toBe("FINISHED");
  });

  it("estimates what the system prompt and the tools add to every request", async () => {
    rig = await makeRig([]);
    const id = await rig.runtime.create({ sessionId: "s-footprint", model: MODEL });
    const { system, tools, toolCount } = await rig.runtime.footprint(id);
    expect(toolCount).toBeGreaterThan(3);
    expect(tools).toBeGreaterThan(0);
    expect(system).toBeGreaterThanOrEqual(0);
  });

  it("runs a shell command in the box and shows the call with its output", async () => {
    rig = await makeRig([callBash("echo from-the-box > out.txt && cat out.txt"), say("done")]);
    const id = await rig.runtime.create({ sessionId: "s2", model: MODEL });
    await send(rig, id, "run it");
    const v = await finished(rig, id);
    const tool = v.items.find((i) => i.kind === "tool");
    expect(tool).toMatchObject({ kind: "tool", name: "bash", status: "done" });
    expect((tool as { output?: string }).output).toContain("from-the-box");
    expect(readFileSync(join(rig.dir, "out.txt"), "utf8")).toContain("from-the-box");
  });

  it("treats a repeated requestId as the same submission", async () => {
    rig = await makeRig([say("once")]);
    const id = await rig.runtime.create({ sessionId: "s3", model: MODEL });
    await send(rig, id, "same", "req-1");
    await send(rig, id, "same", "req-1");
    const v = await finished(rig, id);
    expect(v.items.filter((i) => i.kind === "user")).toHaveLength(1);
    expect(v.items.filter((i) => i.kind === "assistant")).toHaveLength(1);
  });

  it("rejects a message to a busy chat when asked to", async () => {
    rig = await makeRig([callBash("sleep 2"), say("done")]);
    const id = await rig.runtime.create({ sessionId: "s4", model: MODEL });
    await send(rig, id, "go");
    await until(
      () => rig!.runtime.view(id),
      (v) => v.status === "RUNNING"
    );
    expect(await send(rig, id, "again", "r2", "reject").catch((e) => e)).toBeInstanceOf(ConversationBusy);
    await finished(rig, id);
  });

  it("lets a steering message join the running turn", async () => {
    rig = await makeRig([callBash("sleep 1"), say("saw both")]);
    const id = await rig.runtime.create({ sessionId: "s5", model: MODEL });
    await send(rig, id, "first");
    await until(
      () => rig!.runtime.view(id),
      (v) => v.status === "RUNNING"
    );
    await send(rig, id, "also this", "steer-1", "steer");
    const v = await finished(rig, id);
    expect(v.items.filter((i) => i.kind === "user").map((i) => (i as { text: string }).text)).toEqual(["first", "also this"]);
    expect(v.queued).toEqual([]);
  });

  it("stops a running command within seconds and ends FINISHED", async () => {
    rig = await makeRig([callBash("sleep 30; touch survived"), say("never")]);
    const id = await rig.runtime.create({ sessionId: "s6", model: MODEL });
    await send(rig, id, "start");
    await until(
      () => rig!.runtime.view(id),
      (v) => v.items.some((i) => i.kind === "tool")
    );
    await Bun.sleep(300);
    const t0 = Date.now();
    await rig.runtime.abort(id);
    const v = await until(
      () => rig!.runtime.view(id),
      (x) => x.status !== "RUNNING"
    );
    console.log(`abort settled in ${Date.now() - t0}ms`);
    expect(Date.now() - t0).toBeLessThan(5000);
    expect(v.status).not.toBe("ERROR");
    await Bun.sleep(300);
    expect(existsSync(join(rig.dir, "survived"))).toBe(false);
  });

  it("reports a failed model request as ERROR with the reason", async () => {
    const { fauxAssistantMessage } = await import("./helpers.ts");
    rig = await makeRig([fauxAssistantMessage("", { stopReason: "error", errorMessage: "model is down" })]);
    const id = await rig.runtime.create({ sessionId: "s7", model: MODEL });
    await send(rig, id, "hello");
    const v = await until(
      () => rig!.runtime.view(id),
      (x) => x.status === "ERROR",
      20000,
      "ERROR"
    );
    expect(v.error).toContain("model is down");
  });

  it("asks before a shell command in strict mode, runs it once after approval, across a restart", async () => {
    rig = await makeRig([callBash("echo ran >> approved.log"), say("waiting")]);
    rig.setVerdict(() => ({ run: false, reason: "Strict mode asks before every shell command." }));
    const id = await rig.runtime.create({ sessionId: "s8", model: MODEL });
    await send(rig, id, "do it");
    const waiting = await until(
      () => rig!.runtime.view(id),
      (v) => v.status === "WAITING_FOR_CONFIRMATION",
      15000,
      "WAITING_FOR_CONFIRMATION"
    );
    const card = waiting.items.find((i) => i.kind === "approval");
    expect(card).toMatchObject({ kind: "approval", tool: "bash", state: "pending" });
    expect(existsSync(join(rig.dir, "approved.log"))).toBe(false);

    // The app restarts while the approval is pending; the card is still there.
    await rig.restart([callBash("echo ran >> approved.log"), say("all done")]);
    expect((await rig.runtime.view(id)).status).toBe("WAITING_FOR_CONFIRMATION");

    await rig.runtime.decide(id, (card as { approvalId: string }).approvalId, "approve");
    const v = await until(
      () => rig!.runtime.view(id),
      (x) => x.status === "FINISHED" && x.items.some((i) => i.kind === "assistant" && i.text === "all done"),
      20000,
      "retry to finish"
    );
    expect(v.items.find((i) => i.kind === "approval")).toMatchObject({ state: "approved" });
    expect(readFileSync(join(rig.dir, "approved.log"), "utf8")).toBe("ran\n");
  });

  it("does not run a declined call", async () => {
    rig = await makeRig([callBash("touch declined.txt"), say("ok, not doing that")]);
    rig.setVerdict(() => ({ run: false, reason: "ask" }));
    const id = await rig.runtime.create({ sessionId: "s9", model: MODEL });
    await send(rig, id, "do it");
    const waiting = await until(
      () => rig!.runtime.view(id),
      (v) => v.status === "WAITING_FOR_CONFIRMATION",
      15000
    );
    const card = waiting.items.find((i) => i.kind === "approval") as { approvalId: string };
    await rig.runtime.decide(id, card.approvalId, "reject");
    await until(
      () => rig!.runtime.view(id),
      (x) => x.items.some((i) => i.kind === "assistant" && i.text.includes("not doing")),
      20000
    );
    expect(existsSync(join(rig.dir, "declined.txt"))).toBe(false);
  });

  it("denies a call that needs approval when nobody is there, and the agent can report being blocked", async () => {
    const { fauxAssistantMessage, fauxToolCall } = await import("./helpers.ts");
    rig = await makeRig([
      callBash("touch nope.txt"),
      fauxAssistantMessage(fauxToolCall("report_blocked", { reason: "need to run a command" }), { stopReason: "toolUse" }),
      say("unreachable"),
    ]);
    rig.setVerdict(() => ({ run: false, reason: "ask" }));
    rig.setAttended(false);
    const id = await rig.runtime.create({ sessionId: "s10", model: MODEL });
    await send(rig, id, "background job");
    const v = await until(
      () => rig!.runtime.view(id),
      (x) => x.status === "FINISHED" && x.items.filter((i) => i.kind === "tool").length === 2,
      20000
    );
    expect(v.items.some((i) => i.kind === "approval")).toBe(false);
    expect(v.items.filter((i) => i.kind === "tool").map((i) => (i as { status: string }).status)).toEqual(["blocked", "done"]);
    expect(rig.notices).toEqual([{ kind: "blocked", message: "need to run a command" }]);
    expect(existsSync(join(rig.dir, "nope.txt"))).toBe(false);
  });

  it("passes a named shell secret to that command only", async () => {
    rig = await makeRig([callBash("echo token=$GITHUB_TOKEN", { secrets: ["GITHUB_TOKEN"] }), callBash("echo after=[$GITHUB_TOKEN]"), say("ok")]);
    rig.secretsAvailable.GITHUB_TOKEN = "ghp_test";
    const id = await rig.runtime.create({ sessionId: "s11", model: MODEL });
    await send(rig, id, "use the token");
    const v = await finished(rig, id);
    const tools = v.items.filter((i) => i.kind === "tool") as { output?: string; secrets?: string[] }[];
    expect(tools[0]!.output).toContain("token=ghp_test");
    expect(tools[0]!.secrets).toEqual(["GITHUB_TOKEN"]);
    expect(tools[1]!.output).toContain("after=[]");
    expect(rig.secretUses).toHaveLength(1);
  });

  it("tells the model a secret is unavailable instead of running without it", async () => {
    rig = await makeRig([callBash("echo $X", { secrets: ["MISSING"] }), say("ok")]);
    const id = await rig.runtime.create({ sessionId: "s12", model: MODEL });
    await send(rig, id, "go");
    const v = await finished(rig, id);
    const tool = v.items.find((i) => i.kind === "tool") as { status: string; output?: string };
    expect(tool.status).toBe("error");
    expect(tool.output).toContain("MISSING");
  });
});
