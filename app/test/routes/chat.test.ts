// The chat routes against an in-memory runtime and box: sessions, messages, the view stream, projects and files.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { applyPatch, type ChatView } from "@cortex/shared";
import { startAuthedServer } from "../helpers/routeServer.ts";
import type { FakeRuntime } from "../helpers/fakeRuntime.ts";
import { setStatus } from "../helpers/fixtures.ts";

const ctx = await startAuthedServer();
const { getRuntime } = await import("../../src/runtime/index.ts");
const { getConversationId } = await import("../../src/db/sessions.ts");
const runtime = getRuntime() as FakeRuntime;
afterAll(() => ctx.stop());

const newChat = async (body: object = {}) =>
  (await (await ctx.json("/sessions", "POST", body)).json()) as { id: string; mode: string; projectId: string | null; status: string };
const send = (id: string, body: object) => ctx.json(`/sessions/${id}/messages`, "POST", body);

test("a new chat defaults to strict mode, has no project and gets a runtime conversation", async () => {
  const chat = await newChat();
  expect(chat).toMatchObject({ mode: "strict", projectId: null, status: "IDLE" });
  expect(runtime.created.some((c) => c.sessionId === chat.id)).toBe(true);
});

test("a message starts a run, is titled from its first line, and a repeated request id is not sent twice", async () => {
  const chat = await newChat();
  const res = await send(chat.id, { text: "Plan my week\nand more", requestId: "r1" });
  expect(res.status).toBe(202);
  expect(await res.json()).toEqual({ started: true });
  await send(chat.id, { text: "Plan my week\nand more", requestId: "r1" });
  expect(runtime.submitted.filter((s) => s.input.requestId === "r1").length).toBe(1);
  const list = (await (await ctx.api("/sessions")).json()) as { id: string; title: string }[];
  expect(list.find((s) => s.id === chat.id)!.title).toBe("Plan my week");
});

test("a message to a running chat joins it", async () => {
  const chat = await newChat();
  setStatus(chat.id, "RUNNING");
  const res = await send(chat.id, { text: "also this", requestId: "r2" });
  expect(await res.json()).toEqual({ queued: true });
  expect(runtime.submitted.at(-1)!.input.whenBusy).toBe("steer");
});

test("attachments are named in the message text and must stay inside the chat folder", async () => {
  const chat = await newChat();
  await send(chat.id, { text: "look", requestId: "r3", attachments: ["uploads/report.pdf"] });
  expect(runtime.submitted.at(-1)!.input.text).toBe("look\n\n[Attached files]\nuploads/report.pdf");
  expect((await send(chat.id, { text: "x", requestId: "r4", attachments: ["../secrets"] })).status).toBe(400);
  expect((await send(chat.id, { text: "", requestId: "r5" })).status).toBe(400);
});

test("the view route returns the runtime's ChatView and the stream starts with it", async () => {
  const chat = await newChat();
  const view = (await (await ctx.api(`/sessions/${chat.id}/view`)).json()) as ChatView;
  expect(view.status).toBe("IDLE");

  const res = await ctx.api(`/sessions/${chat.id}/stream`);
  const reader = res.body!.getReader();
  let text = "";
  while (!text.includes("\n\n")) text += new TextDecoder().decode((await reader.read()).value);
  await reader.cancel();
  expect(text).toContain("event: view");
  const patch = JSON.parse(text.split("data: ")[1]!.split("\n")[0]!);
  expect(patch.from).toBe(0);
  expect(applyPatch(null, patch).sessionId).toBe(getConversationId(chat.id)!);
});

test("stop, resume and approvals go to the runtime; resume only after an error", async () => {
  const chat = await newChat();
  await ctx.api(`/sessions/${chat.id}/stop`, { method: "POST" });
  expect(runtime.aborted).toContain(getConversationId(chat.id)!);
  expect((await ctx.api(`/sessions/${chat.id}/resume`, { method: "POST" })).status).toBe(409);
  setStatus(chat.id, "ERROR", "boom");
  expect((await ctx.api(`/sessions/${chat.id}/resume`, { method: "POST" })).status).toBe(202);
  expect((await ctx.json(`/sessions/${chat.id}/approvals/abc`, "POST", { answer: "approve" })).status).toBe(202);
  expect(runtime.decided.at(-1)).toMatchObject({ approvalId: "abc", answer: "approve" });
});

test("deleting an artifact asks the runtime to hide it; an unknown chat is a 404", async () => {
  const chat = await newChat();
  expect((await ctx.api(`/sessions/${chat.id}/artifacts/${encodeURIComponent("12:artifact")}`, { method: "DELETE" })).status).toBe(202);
  expect(runtime.hidden.at(-1)).toMatchObject({ target: "12:artifact" });
  expect((await ctx.api("/sessions/nope/artifacts/x", { method: "DELETE" })).status).toBe(404);
});

test("renaming an artifact asks the runtime to rename it by key; a blank title is refused", async () => {
  const chat = await newChat();
  const url = `/sessions/${chat.id}/artifacts/${encodeURIComponent("ab12cd34")}`;
  expect((await ctx.json(url, "PATCH", { title: "  Plan  " })).status).toBe(202);
  expect(runtime.renamed.at(-1)).toMatchObject({ key: "ab12cd34", title: "Plan" });
  expect((await ctx.json(url, "PATCH", { title: "  " })).status).toBe(400);
  expect((await ctx.json("/sessions/nope/artifacts/x", "PATCH", { title: "a" })).status).toBe(404);
});

test("mode changes while the chat works, the model does not", async () => {
  const chat = await newChat();
  setStatus(chat.id, "RUNNING");
  expect((await (await ctx.json(`/sessions/${chat.id}/settings`, "PATCH", { mode: "auto" })).json()).mode).toBe("auto");
  expect((await ctx.json(`/sessions/${chat.id}/settings`, "PATCH", { model: "other" })).status).toBe(409);
});

test("archiving marks the chat and keeps it", async () => {
  const chat = await newChat();
  const res = await ctx.json(`/sessions/${chat.id}/archived`, "PATCH", { archived: true });
  expect((await res.json()).archived).toBe(true);
});

test("archiving turns the heartbeat off", async () => {
  const chat = await newChat();
  expect((await (await ctx.json(`/sessions/${chat.id}/heartbeat`, "PATCH", { enabled: true, intervalMinutes: 30 })).json()).heartbeatEnabled).toBe(true);
  const res = await ctx.json(`/sessions/${chat.id}/archived`, "PATCH", { archived: true });
  expect((await res.json()).heartbeatEnabled).toBe(false);
});

test("projects: create, move a chat in with a note for the model, refuse while running, move out", async () => {
  const project = (await (await ctx.json("/projects", "POST", { name: "Route project" })).json()) as { id: string; slug: string };
  const chat = await newChat();
  const moved = await ctx.json(`/sessions/${chat.id}/project`, "PUT", { projectId: project.id });
  expect((await moved.json()).projectId).toBe(project.id);
  expect(runtime.notes.at(-1)!.text).toContain(`/workspace/projects/${project.slug}/shared`);

  setStatus(chat.id, "RUNNING");
  expect((await ctx.json(`/sessions/${chat.id}/project`, "PUT", { projectId: null })).status).toBe(409);
  setStatus(chat.id, "FINISHED");
  expect((await (await ctx.json(`/sessions/${chat.id}/project`, "PUT", { projectId: null })).json()).projectId).toBeNull();
  expect((await ctx.json(`/sessions/${chat.id}/project`, "PUT", { projectId: "nope" })).status).toBe(404);

  const list = (await (await ctx.api("/projects")).json()) as { id: string; chatCount: number }[];
  expect(list.find((p) => p.id === project.id)!.chatCount).toBe(0);
  const renamed = await ctx.json(`/projects/${project.id}`, "PATCH", { name: "Renamed" });
  expect(await renamed.json()).toMatchObject({ name: "Renamed", slug: project.slug });
});

const upload = (chatId: string, name: string, body: BodyInit) =>
  fetch(`${ctx.base}/api/sessions/${chatId}/files?scope=chat&name=${encodeURIComponent(name)}`, { method: "POST", headers: { Cookie: ctx.cookie }, body });

test("uploading a name that exists keeps both files, and a missing name or body is refused", async () => {
  const chat = await newChat();
  await upload(chat.id, "a.txt", "one");
  expect(await (await upload(chat.id, "a.txt", "two")).json()).toEqual({ file: { name: "a-2.txt", path: "uploads/a-2.txt" } });
  expect((await upload(chat.id, "", "x")).status).toBe(400);
});

test("files: upload to the chat folder, list, read, delete; no way out of the folder; no project folder without a project", async () => {
  const chat = await newChat();
  const up = await upload(chat.id, "note.txt", "hello world");
  expect(await up.json()).toEqual({ file: { name: "note.txt", path: "uploads/note.txt" } });

  const list = (await (await ctx.api(`/sessions/${chat.id}/files?scope=chat&path=uploads`)).json()) as { name: string }[];
  expect(list.map((f) => f.name)).toEqual(["note.txt"]);
  const content = await ctx.api(`/sessions/${chat.id}/files/content?scope=chat&path=uploads/note.txt`);
  expect(await content.text()).toBe("hello world");
  expect(content.headers.get("x-content-type-options")).toBe("nosniff");

  expect((await ctx.api(`/sessions/${chat.id}/files/content?scope=chat&path=../../etc/passwd`)).status).toBe(404);

  expect((await ctx.api(`/sessions/${chat.id}/files?scope=project`)).status).toBe(404);

  expect((await ctx.api(`/sessions/${chat.id}/files?scope=chat&path=uploads/note.txt`, { method: "DELETE" })).status).toBe(200);
  expect(((await (await ctx.api(`/sessions/${chat.id}/files?scope=chat&path=uploads`)).json()) as unknown[]).length).toBe(0);
});

test("an uploaded html file is served as an attachment, never as a page", async () => {
  const chat = await newChat();
  await upload(chat.id, "x.html", "<script>alert(1)</script>");
  const res = await ctx.api(`/sessions/${chat.id}/files/content?scope=chat&path=uploads/x.html`);
  expect(res.headers.get("content-type")).toBe("application/octet-stream");
  expect(res.headers.get("content-disposition")).toContain("attachment");
});

beforeAll(() => {});

test("the context breakdown splits the newest request into messages, system prompt and tools", async () => {
  const chat = await newChat();
  const res = await ctx.api(`/sessions/${chat.id}/context`);
  expect(res.status).toBe(200);
  // The fake runtime reports no usage yet, so only the estimated parts are known.
  expect(await res.json()).toEqual({ system: 100, tools: 200, toolCount: 3, messages: 0 });
  expect((await ctx.api("/sessions/nope/context")).status).toBe(404);
});

const rewind = (id: string, body: object) => ctx.json(`/sessions/${id}/rewind`, "POST", body);
const withUserMessage = async (text: string, attachments: { filename: string; relPath: string; kind: "other"; size: number }[] = []) => {
  const chat = await newChat();
  runtime.lastItems.set(getConversationId(chat.id)!, [{ kind: "user", id: "41", text, ...(attachments.length ? { attachments } : {}) }]);
  return chat;
};

test("editing a message rewinds the chat to it and sends the new text with the same attachments", async () => {
  const file = { filename: "report.pdf", relPath: "uploads/report.pdf", kind: "other" as const, size: 0 };
  const chat = await withUserMessage("first draft", [file]);
  const res = await rewind(chat.id, { itemId: "41", text: "second draft", requestId: "e1" });
  expect(res.status).toBe(202);
  expect(runtime.rewound.at(-1)).toEqual({ id: getConversationId(chat.id)!, itemId: "41" });
  expect(runtime.submitted.at(-1)!.input).toMatchObject({ text: "second draft\n\n[Attached files]\nuploads/report.pdf", requestId: "e1", whenBusy: "reject" });
});

test("retrying sends the original text again", async () => {
  const chat = await withUserMessage("do the thing");
  expect((await rewind(chat.id, { itemId: "41", requestId: "e2" })).status).toBe(202);
  expect(runtime.submitted.at(-1)!.input.text).toBe("do the thing");
});

test("a rewind of a message that is gone, an empty edit, or a running chat changes nothing", async () => {
  const chat = await withUserMessage("keep me");
  const rewound = runtime.rewound.length;
  expect((await rewind(chat.id, { itemId: "99", requestId: "e3" })).status).toBe(404);
  expect((await rewind(chat.id, { itemId: "41", text: "  ", requestId: "e4" })).status).toBe(400);
  runtime.statusOf.set(getConversationId(chat.id)!, "RUNNING");
  expect((await rewind(chat.id, { itemId: "41", requestId: "e5" })).status).toBe(409);
  expect(runtime.rewound.length).toBe(rewound);
  expect((await rewind("nope", { itemId: "41", requestId: "e6" })).status).toBe(404);
});

test("a message that cannot be sent again is checked before the chat forgets anything", async () => {
  const chat = await withUserMessage("look", [{ filename: "x", relPath: "../x", kind: "other", size: 1 }]);
  const rewound = runtime.rewound.length;
  expect((await rewind(chat.id, { itemId: "41", requestId: "e7" })).status).toBe(400);
  expect(runtime.rewound.length).toBe(rewound);
});

test("a chat cannot be created while no default model is set", async () => {
  const { deleteConfigOverrideKey, updateConfigOverride } = await import("../../src/config/load.ts");
  await deleteConfigOverrideKey("model", "provider");
  await deleteConfigOverrideKey("model", "name");
  try {
    expect((await ctx.json("/sessions", "POST", {})).status).toBe(409);
  } finally {
    await updateConfigOverride({ model: { provider: "ollama-cloud", name: "deepseek-v4.1-flash" } });
  }
});
