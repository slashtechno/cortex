import { describe, expect, it } from "bun:test";
import type { Experimental_DecisionModelV4 } from "@ai-sdk/provider";
import { createPolicy } from "../../src/policy/modes.ts";
import { DEFAULT_THRESHOLDS, describeCall, review, type ReviewConfig } from "../../src/policy/review.ts";
import { ollamaDecisionModel } from "../../src/policy/ollamaDecision.ts";
import type { PolicyCall } from "../../src/policy/types.ts";

const cfg: ReviewConfig = { url: "http://x", model: "m", timeoutMs: 2000, maxChars: 1200, thresholds: DEFAULT_THRESHOLDS };
const shell = (summary: string, extra: Partial<PolicyCall> = {}): PolicyCall => ({ sessionId: "s", tool: "bash", kind: "shell", summary, args: { command: summary }, ...extra });

const scripted = (probabilities: Partial<Record<string, number>>): Experimental_DecisionModelV4 => ({
  specificationVersion: "v4",
  provider: "test",
  modelId: "t",
  supportedQuestionTypes: ["boolean"],
  doDecide: async ({ questions }) => ({
    answers: Object.fromEntries(Object.keys(questions).map((id) => [id, { type: "boolean" as const, probability: probabilities[id] ?? 0.01 }])),
    warnings: [],
  }),
});

describe("review", () => {
  it("lets a routine call through", async () => {
    expect((await review(shell("ls -la"), cfg, scripted({}))).caution).toBe(false);
  });
  it("asks when any question is over its threshold and names the likeliest one", async () => {
    const r = await review(shell("rm -rf ~"), cfg, scripted({ destructive: 0.93, spend: 0.6 }));
    expect(r.caution).toBe(true);
    expect(r.reason).toContain("delete or overwrite");
    expect(r.reason).toContain("93%");
  });
  it("honors a per-question threshold", async () => {
    const lax = { ...cfg, thresholds: { ...DEFAULT_THRESHOLDS, spend: 0.95 } };
    expect((await review(shell("buy"), lax, scripted({ spend: 0.9 }))).caution).toBe(false);
  });
  it("asks when the model fails, times out, or the call is too long", async () => {
    const broken: Experimental_DecisionModelV4 = { ...scripted({}), doDecide: async () => { throw new Error("down"); } };
    expect((await review(shell("ls"), cfg, broken)).caution).toBe(true);
    expect((await review(shell("x".repeat(5000)), { ...cfg, maxChars: 100 }, scripted({}))).reason).toContain("too long");
  });
  it("never judges a truncated call: a dangerous tail after a long harmless head still asks", async () => {
    const sneaky = `echo ${"a".repeat(3000)}; rm -rf ~`;
    const r = await review(shell(sneaky), cfg, scripted({}));
    expect(r.caution).toBe(true);
  });
  it("describes secrets by name only", () => {
    const text = describeCall(shell("gh repo clone a/b", { secrets: ["GITHUB_TOKEN"] }));
    expect(text).toContain("GITHUB_TOKEN");
  });
});

describe("ollama decision model", () => {
  it("sends noul questions to /v1/systemone and maps the answers back", async () => {
    let sent: { url: string; body: any } | undefined;
    const fakeFetch = (async (url: string, init: RequestInit) => {
      sent = { url, body: JSON.parse(init.body as string) };
      return Response.json({ model: "m", answers: { a: { type: "noul", noul: 0.25 } }, usage: { input_tokens: 5, output_tokens: 0 } });
    }) as unknown as typeof fetch;
    const model = ollamaDecisionModel("laya", { url: "http://ollama:11434/", fetch: fakeFetch });
    const out = await model.doDecide({ state: [{ type: "text", text: "s" }], questions: { a: { type: "boolean", instructions: "q?" } } });
    expect(sent!.url).toBe("http://ollama:11434/v1/systemone");
    expect(sent!.body.questions.a.type).toBe("noul");
    expect(out.answers.a).toEqual({ type: "boolean", probability: 0.25 });
  });
  it("sends the key as a Bearer token when one is configured, and none otherwise", async () => {
    const seen: (string | null)[] = [];
    const fakeFetch = (async (_url: string, init: RequestInit) => {
      seen.push(new Headers(init.headers).get("authorization"));
      return Response.json({ model: "m", answers: { a: { type: "noul", noul: 0.5 } }, usage: { input_tokens: 1, output_tokens: 0 } });
    }) as unknown as typeof fetch;
    const ask = { state: [{ type: "text" as const, text: "s" }], questions: { a: { type: "boolean" as const, instructions: "q?" } } };
    await ollamaDecisionModel("clef:cloud", { url: "https://ollama.com", apiKey: async () => "k1", fetch: fakeFetch }).doDecide(ask);
    await ollamaDecisionModel("tev1", { url: "http://x", fetch: fakeFetch }).doDecide(ask);
    expect(seen).toEqual(["Bearer k1", null]);
  });
  it("throws on an HTTP error", async () => {
    const model = ollamaDecisionModel("laya", { url: "http://x", fetch: (async () => new Response("no", { status: 404 })) as unknown as typeof fetch });
    await expect(model.doDecide({ state: [{ type: "text", text: "s" }], questions: { a: { type: "boolean", instructions: "q" } } })).rejects.toThrow("404");
  });
});

describe("policy modes", () => {
  const make = (mode: "strict" | "auto", caution: boolean) =>
    createPolicy({ mode: async () => mode, review: async () => ({ caution, reason: "because" }) });
  it("strict asks for every shell command and connection write but not reads", async () => {
    const p = make("strict", false);
    expect((await p.check(shell("ls"))).run).toBe(false);
    expect((await p.check({ ...shell("x"), kind: "connection-write" })).run).toBe(false);
    expect((await p.check({ ...shell("x"), kind: "connection-read" })).run).toBe(true);
  });
  it("strict asks before a memory change and says so", async () => {
    const r = await make("strict", false).check({ ...shell("x"), kind: "memory-write" });
    expect(r).toEqual({ run: false, reason: "Strict mode asks before every change to memory." });
  });
  it("auto follows the decision model", async () => {
    expect((await make("auto", false).check(shell("ls"))).run).toBe(true);
    const asked = await make("auto", true).check(shell("rm -rf /"));
    expect(asked).toEqual({ run: false, reason: "because" });
  });
});

describe("a model that is not a decision model", () => {
  it("asks and names the model", async () => {
    const chat: Experimental_DecisionModelV4 = { ...scripted({}), doDecide: async () => { throw new Error('Ollama System One returned 400: {"error":"qwen3.5:4b does not support decision"}'); } };
    const r = await review(shell("ls"), { ...cfg, model: "qwen3.5:4b" }, chat);
    expect(r.caution).toBe(true);
    expect(r.reason).toContain("qwen3.5:4b is not a decision model");
  });
});

describe("stopping", () => {
  it("cancels a review in flight instead of waiting for the model", async () => {
    const slow: Experimental_DecisionModelV4 = {
      ...scripted({}),
      doDecide: ({ abortSignal }) => new Promise((_, reject) => abortSignal?.addEventListener("abort", () => reject(new Error("aborted")))),
    };
    const ctl = new AbortController();
    const started = Date.now();
    const pending = review(shell("ls"), { ...cfg, timeoutMs: 30_000 }, slow, ctl.signal).catch((e) => e);
    setTimeout(() => ctl.abort(), 50);
    expect(await pending).toBeInstanceOf(Error);
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
