// Chat search: stemmed words, trigrams and titles fused into one hit per chat, scoped to a project or not, for the API and the agent's tools.
import { expect, test } from "bun:test";
import { MARK } from "@cortex/shared";
import { matchQuery, trigramQuery } from "../src/store/search.ts";
import { fuse, RRF_K } from "../src/search/fuse.ts";
import type { Store } from "../src/store/index.ts";
import { builtinTools } from "../src/tools/index.ts";
import { rig, settled, signIn } from "./helpers.ts";

const usage = { input: 0, cached: 0, output: 0 };
function chat(store: Store, o: { title: string; projectId?: string; user: string; reply?: string }) {
  const t = store.createTask({ model: "fake", title: o.title, ...(o.projectId ? { projectId: o.projectId } : {}) });
  store.append(t.id, "message.user", { text: o.user, requestId: crypto.randomUUID() });
  if (o.reply) store.append(t.id, "message.assistant", { runId: "r", text: o.reply, toolCalls: [], usage });
  return t;
}

test("queries are quoted words or their trigrams, so FTS5 syntax and short words are only text", () => {
  expect(matchQuery('dent" OR *')).toBe('"dent" OR "OR" OR "*"');
  expect(matchQuery("   ")).toBeNull();
  expect(trigramQuery("Kubernets")).toBe('"kub" OR "ube" OR "ber" OR "ern" OR "rne" OR "net" OR "ets"');
  expect(trigramQuery("a to")).toBeNull();
  // Code points, not UTF-16 halves.
  expect(trigramQuery("🚀🚀🚀")).toBe('"🚀🚀🚀"');
});

test("fusion ranks a key found by several lists above one found first by only one", () => {
  expect(fuse([["a", "b"], ["b", "c"], []])).toEqual(["b", "a", "c"]);
  expect(fuse([["x"], ["y"]])).toEqual(["x", "y"]);
  expect(RRF_K).toBeGreaterThan(0);
});

test("the trigram index finds substrings and near spellings, with matches between marks", () => {
  const r = rig([]);
  const t = chat(r.store, { title: "Cluster", user: "I deployed kubernetes on the home server", reply: "The cluster is up." });
  const hits = r.store.chatTrigramHits("kuberntes", {}, 5);
  expect(hits).toMatchObject([{ taskId: t.id, title: "Cluster", projectName: "Home", role: "user" }]);
  expect(hits[0]!.snippet).toContain(`${MARK.open}kuber`);
  expect(r.store.chatWordHits("kuberntes", {}, 5)).toEqual([]);
  // Stemming: "deploying" finds "deployed".
  expect(r.store.chatWordHits("deploying", {}, 5)).toMatchObject([{ taskId: t.id }]);
  r.close();
});

test("one hit per chat, in scope, from the lists that found it; Home's feed and the asking chat are left out", async () => {
  const r = rig([]);
  const other = r.store.createProject({ slug: "garden", name: "Garden" });
  const a = chat(r.store, { title: "Tomatoes", projectId: other.id, user: "When do I plant tomatoes?", reply: "Plant tomatoes after the last frost." });
  const b = chat(r.store, { title: "Invoice", user: "The tomato invoice from Acme" });
  const c = chat(r.store, { title: "Tomato sauce", user: "A recipe, please" });
  const all = await r.search.search("tomato", {}, 10);
  expect(all.semantic).toBe("off");
  expect(new Set(all.hits.map((h) => h.taskId))).toEqual(new Set([a.id, b.id, c.id]));
  expect(all.hits[0]).toMatchObject({ taskId: a.id, projectId: other.id, projectName: "Garden", via: ["keyword", "fuzzy"] });
  expect(all.hits.find((h) => h.taskId === c.id)).toMatchObject({ seq: null, role: null, snippet: "", via: ["keyword"] });
  expect((await r.search.search("tomatoes", { projectId: other.id }, 10)).hits.map((h) => h.taskId)).toEqual([a.id]);
  expect((await r.search.search("tomatoes", { excludeTaskId: a.id }, 10)).hits.map((h) => h.taskId)).not.toContain(a.id);
  expect((await r.search.search("tomatoes", {}, 1)).hits).toHaveLength(1);
  expect((await r.search.search("Home", {}, 10)).hits).toEqual([]);
  r.close();
});

test("search_tasks looks everywhere by default and read_task pages a task by id or link", async () => {
  const r = rig([
    { text: "", calls: [{ tool: "search_tasks", args: { query: "frost" } }] },
    { text: "", calls: [{ tool: "search_tasks", args: { query: "frost", project: "this" } }] },
    { text: "done" },
  ]);
  const garden = r.store.createProject({ slug: "garden", name: "Garden" });
  const a = chat(r.store, { title: "Tomatoes", projectId: garden.id, user: "When is the last frost?", reply: "Mid May, usually." });
  for (let i = 0; i < 5; i++) r.store.append(a.id, "message.user", { text: `Note ${i} ${"x".repeat(200)}`, requestId: crypto.randomUUID() });
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "what did I learn about frost?");
  await settled(r.store, t.id);
  const outputs = r.store.events(t.id).flatMap((e) => (e.type === "tool.finished" ? [e.data.output] : []));
  expect(outputs[0]).toContain(`"Tomatoes" in Garden, `);
  expect(outputs[0]).toContain(`(/t/${a.id}#`);
  expect(outputs[0]).toContain("[frost]");
  expect(outputs[1]).toBe("No other task matches.");

  const read = builtinTools().get("read_task")!;
  const ctx = { task: t, resultChars: 700, services: r.services } as unknown as Parameters<typeof read.run>[1];
  const first = await read.run(read.schema.parse({ task: `[Tomatoes](/t/${a.id})` }), ctx);
  expect(first.output).toStartWith(`"Tomatoes" in Garden (/t/${a.id})`);
  expect(first.output).toContain("] user, ");
  expect(first.output).toContain("When is the last frost?");
  expect(first.output).toContain("] reply, ");
  expect(first.output.length).toBeLessThanOrEqual(700);
  const from = Number(first.output.match(/read_task with from (\d+)\]$/)?.[1]);
  expect(from).toBeGreaterThan(0);
  const next = await read.run(read.schema.parse({ task: `https://cortex.example/t/${a.id}#3`, from }), ctx);
  expect(next.output).toContain(`[${from}] user`);
  expect((await read.run(read.schema.parse({ task: "t_nope" }), ctx)).output).toBe("There is no task t_nope.");
  r.close();
});

test("GET /api/search needs a session, checks its query and scopes to a project", async () => {
  const r = rig([]);
  const garden = r.store.createProject({ slug: "garden", name: "Garden" });
  chat(r.store, { title: "Tomatoes", projectId: garden.id, user: "Plant tomatoes in May" });
  chat(r.store, { title: "Shopping", user: "Buy tomatoes" });
  expect((await r.api.request("http://localhost/api/search?q=tomatoes", { headers: { host: "localhost" } })).status).toBe(401);
  const call = await signIn(r);
  expect((await call("GET", "/search?q=%20")).status).toBe(400);
  expect((await call("GET", "/search?q=x&project=p_nope")).status).toBe(404);
  const all = await (await call("GET", "/search?q=tomatoes")).json();
  expect(all.hits).toHaveLength(2);
  const one = await (await call("GET", `/search?q=tomatoes&project=${garden.id}&limit=5`)).json();
  expect(one.hits.map((h: { taskTitle: string }) => h.taskTitle)).toEqual(["Tomatoes"]);
  r.close();
});

test("a fuzzy hit needs two trigrams in a row, so one shared syllable is not a match", () => {
  const r = rig([]);
  const t = chat(r.store, { title: "Shop", user: "Write a shopping list" });
  chat(r.store, { title: "Net", user: "The ingress keeps failing" });
  expect(r.store.chatTrigramHits("ingres", {}, 5).map((m) => m.title)).toEqual(["Net"]);
  expect(r.store.chatTrigramHits("ingress", {}, 5).map((m) => m.taskId)).not.toContain(t.id);
  // A three-letter word is one trigram.
  expect(r.store.chatTrigramHits("ing", {}, 5)).toHaveLength(2);
  r.close();
});

test("with a search model, every document gets a vector while no run is live, and a query finds chats by meaning", async () => {
  const r = rig([]);
  const garden = chat(r.store, { title: "Garden", user: "Seedlings of tomato want warm soil", reply: "Plant them out in May." });
  chat(r.store, { title: "Cluster", user: "The ingress controller keeps failing" });
  chat(r.store, { title: "Empty", user: "" });
  expect((await r.search.search("tomato", {}, 5)).semantic).toBe("off");

  const p = r.store.providers()[0]!;
  r.models.setChoice("search", { providerId: p.id, model: "fake-embed" });
  expect(r.search.status()).toEqual({ done: 0, total: 3, error: null });
  // A live run holds indexing back.
  r.runner.quiet = () => false;
  await r.meaning.index();
  expect(r.model.embeds).toEqual([]);
  r.runner.quiet = () => true;
  await r.meaning.index();
  // One batch holds every document; an empty one is never sent.
  expect(r.model.embeds.map((e) => e.input.length)).toEqual([3]);
  expect(r.search.status()).toEqual({ done: 3, total: 3, error: null });

  // "vegetables" shares no word, stem or trigram run with the chat; this embedding puts it beside "tomato".
  r.model.embed = async (q) => q.input.map((t) => (/tomato|vegetable/i.test(t) ? [1, 0] : [0, 1]));
  r.models.setChoice("search", { providerId: p.id, model: "toy-embed" });
  await r.meaning.index();
  const res = await r.search.search("vegetables", {}, 5);
  expect(res.semantic).toBe("on");
  expect(res.hits).toMatchObject([{ taskId: garden.id, seq: 1, via: ["meaning"] }]);
  const tool = builtinTools().get("search_tasks")!;
  const other = r.store.createTask({ model: "fake" });
  const ctx = { task: other, services: r.services } as unknown as Parameters<typeof tool.run>[1];
  expect((await tool.run(tool.schema.parse({ query: "vegetables" }), ctx)).output).toContain(`(/t/${garden.id}#1, the user wrote, close in meaning)`);

  // Another model's vectors are dropped and the chats indexed again.
  r.models.setChoice("search", { providerId: p.id, model: "other-embed" });
  expect(r.search.status().done).toBe(0);
  r.close();
});

test("a query's vector that does not come in time leaves the search to words", async () => {
  const r = rig([]);
  const t = chat(r.store, { title: "Garden", user: "Seedlings of tomato want warm soil" });
  r.models.setChoice("search", { providerId: r.store.providers()[0]!.id, model: "fake-embed" });
  await r.meaning.index();
  r.model.embedError = "timed out";
  const res = await r.search.search("tomato", {}, 5);
  expect(res.hits.map((h) => h.taskId)).toEqual([t.id]);
  expect(res.hits[0]!.via).not.toContain("meaning");
  r.close();
});

test("a document the search model refuses gets an empty vector and never holds the rest back; a model that refuses everything is an error", async () => {
  const r = rig([]);
  chat(r.store, { title: "A", user: "first message" });
  chat(r.store, { title: "B", user: "TOO LONG for the server" });
  chat(r.store, { title: "C", user: "third message" });
  r.models.setChoice("search", { providerId: r.store.providers()[0]!.id, model: "fake-embed" });
  r.model.embed = async (q) => {
    if (q.input.some((t) => t.startsWith("TOO LONG"))) throw new Error("input too long");
    return q.input.map(() => [1, 0]);
  };
  await r.meaning.index();
  expect(r.search.status()).toEqual({ done: 3, total: 3, error: null });
  expect((await r.search.search("message", {}, 5)).hits.map((h) => h.taskTitle).sort()).toEqual(["A", "C"]);

  r.models.setChoice("search", { providerId: r.store.providers()[0]!.id, model: "broken" });
  r.model.embed = async () => {
    throw new Error("model not found");
  };
  await r.meaning.index();
  expect(r.search.status()).toEqual({ done: 0, total: 3, error: "model not found" });
  // A failure waits before trying again.
  let tries = 0;
  r.model.embed = async (q) => (tries++, q.input.map(() => [1, 0]));
  await r.meaning.index();
  expect(tries).toBe(0);
  r.close();
});
