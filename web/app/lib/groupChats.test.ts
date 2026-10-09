import { expect, test } from "bun:test";
import type { Project, Session } from "@cortex/shared";
import { chatOrder, groupChats } from "./groupChats.ts";

const chat = (id: string, over: Partial<Session> = {}): Session =>
  ({ id, title: id, status: "FINISHED", trigger: "chat", jobId: null, projectId: null, archived: false, updatedAt: "2026-10-01T00:00:00Z", createdAt: "2026-10-01T00:00:00Z", ...over }) as Session;
const project = (id: string, over: Partial<Project> = {}): Project => ({ id, name: id, slug: id, archived: false, chatCount: 0, createdAt: "2026-09-01T00:00:00Z", ...over });

test("chats sit under their project, and chats with no project come last", () => {
  const out = groupChats([chat("a", { projectId: "p1" }), chat("b"), chat("c", { projectId: "p1" })], [project("p1")], { showArchived: false });
  expect(out.groups.map((g) => [g.key, g.chats.map((c) => c.id)])).toEqual([["p1", ["a", "c"]], ["none", ["b"]]]);
});

test("the project with the most recently active chat comes first", () => {
  const out = groupChats(
    [chat("a", { projectId: "p1", updatedAt: "2026-10-01T00:00:00Z" }), chat("b", { projectId: "p2", updatedAt: "2026-10-05T00:00:00Z" })],
    [project("p1"), project("p2")],
    { showArchived: false }
  );
  expect(out.groups.map((g) => g.key)).toEqual(["p2", "p1", "none"]);
});

test("archived chats and projects are hidden until asked for, and counted", () => {
  const sessions = [chat("a", { archived: true }), chat("b")];
  const projects = [project("p1", { archived: true })];
  const hidden = groupChats(sessions, projects, { showArchived: false });
  expect(hidden.groups.map((g) => g.key)).toEqual(["none"]);
  expect(hidden.groups[0]!.chats.map((c) => c.id)).toEqual(["b"]);
  expect(hidden.archivedCount).toBe(2);
  const shown = groupChats(sessions, projects, { showArchived: true });
  expect(shown.groups.map((g) => g.key)).toEqual(["p1", "none"]);
  expect(shown.groups[1]!.chats.map((c) => c.id)).toEqual(["a", "b"]);
});

test("an empty project still shows, so a chat can be dropped on it", () => {
  expect(groupChats([], [project("p1")], { showArchived: false }).groups.map((g) => g.key)).toEqual(["p1", "none"]);
});

test("a chat in a hidden archived project is shown under No project", () => {
  const out = groupChats([chat("a", { projectId: "p1" })], [project("p1", { archived: true })], { showArchived: false });
  expect(out.groups.find((g) => g.key === "none")!.chats.map((c) => c.id)).toEqual(["a"]);
});

test("scheduled runs are kept apart", () => {
  const out = groupChats([chat("a"), chat("s", { trigger: "scheduled" })], [], { showArchived: false });
  expect(out.scheduled.map((c) => c.id)).toEqual(["s"]);
  expect(chatOrder(out).map((c) => c.id)).toEqual(["a", "s"]);
});
