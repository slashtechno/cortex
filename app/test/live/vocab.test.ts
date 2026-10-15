// The vocab task that took 124 tool calls in the old design: clone a repository, read a file, write a summary next to it.
// Runs the real adapter, the real box daemon and a small local model whose context window is capped at 32k.
//   bun test app/test/live/vocab.test.ts      (needs Ollama with the model pulled)
import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createModels, createProvider } from "@earendil-works/pi-ai";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { MODEL_PROFILES } from "@cortex/shared";
import { HttpBox } from "../../src/box/http.ts";
import { createPiDurableRuntime } from "../../src/runtime/piDurable/adapter.ts";
import { openBunSqliteStorage } from "../../src/runtime/piDurable/bunSqlite.ts";
import { vaultSecrets } from "../../src/secrets/vaultSecrets.ts";

process.env.EXEC_TOKEN = "t";
const MODEL = process.env.VOCAB_MODEL ?? "qwen3.5:4b";
const OLLAMA = process.env.VOCAB_OLLAMA ?? "http://localhost:11434";
const available = await fetch(`${OLLAMA}/api/tags`, { signal: AbortSignal.timeout(1500) })
  .then(async (r) => ((await r.json()) as { models: { name: string }[] }).models.some((m) => m.name === MODEL))
  .catch(() => false);

test.skipIf(!available)(`${MODEL} with a 32k window clones, reads and writes in few calls`, async () => {
  const dir = mkdtempSync(join(tmpdir(), "vocab-"));
  // The origin lives outside the agent's folder, so a clone is the only way to get its files.
  const repo = join(mkdtempSync(join(tmpdir(), "vocab-origin-")), "vocab-repo");
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  writeFileSync(join(repo, "words.txt"), "ephemeral\nlaconic\nperfunctory\nsalient\n");
  execFileSync("git", ["-C", repo, "add", "."]);
  execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "words"]);

  const { default: daemon, setToken } = await import("../../../exec/src/index.ts");
setToken(() => "t");
  const server = Bun.serve({ port: 0, fetch: daemon.fetch, idleTimeout: 0 });
  const models = createModels();
  models.setProvider(
    createProvider({
      id: "ollama",
      name: "Ollama",
      baseUrl: `${OLLAMA}/v1`,
      auth: { apiKey: { name: "Ollama", resolve: async () => ({ auth: { apiKey: "ollama" } }) } },
      models: [{ id: MODEL, name: MODEL, api: "openai-completions", provider: "ollama", baseUrl: `${OLLAMA}/v1`, reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 32768, maxTokens: 4096, compat: { supportsDeveloperRole: false, supportsReasoningEffort: false } }],
      api: openAICompletionsApi(),
    })
  );
  const runtime = await createPiDurableRuntime(
    {
      box: new HttpBox({ url: `http://localhost:${server.port}`, token: () => "t" }),
      policy: { check: async () => ({ run: true }) },
      secrets: vaultSecrets,
      host: { cwd: async () => dir, profile: async () => MODEL_PROFILES.default, attended: () => true, setTitle: () => {}, notify: () => {}, onStatus: () => {} },
      tools: async () => [],
      systemPrompt: async () => `You are a coding agent. Your working folder is ${dir}. Use the bash tool and the file tools.`,
    },
    { storage: await openBunSqliteStorage(":memory:"), models, ensureModel: async () => ({ contextWindow: 32768 }) }
  );
  try {
    const id = await runtime.create({ sessionId: "vocab", model: { provider: "ollama", model: MODEL } });
    await runtime.submit(id, {
      text: `Clone ${repo} with git, read words.txt in the clone, and write definitions.md in the clone with one line per word in the form "word: short definition". Then tell me you are done.`,
      requestId: "v1",
      whenBusy: "reject",
    });
    let view = await runtime.view(id);
    for (let i = 0; i < 240 && (view.status === "RUNNING" || view.status === "IDLE"); i++) {
      await Bun.sleep(1000);
      view = await runtime.view(id);
    }
    const calls = view.items.filter((i) => i.kind === "tool");
    console.log(`${MODEL}: ${view.status}, ${calls.length} tool calls, context ${view.contextTokens ?? "?"} tokens`);
    for (const c of calls) console.log(`  ${(c as { status: string }).status} ${JSON.stringify((c as { args: unknown }).args).slice(0, 150)}`);
    expect(view.status).toBe("FINISHED");
    expect(calls.length).toBeLessThanOrEqual(12);
    // The agent names the clone; find the file it wrote anywhere under the working folder.
    const found = execFileSync("find", [dir, "-name", "definitions.md"]).toString().trim().split("\n")[0];
    expect(found).toBeTruthy();
    const text = readFileSync(found!, "utf-8");
    for (const w of ["ephemeral", "laconic", "perfunctory", "salient"]) expect(text).toContain(w);
    expect(view.contextTokens ?? 0).toBeLessThan(32768);
  } finally {
    await runtime.close();
    server.stop(true);
  }
}, 300000);
