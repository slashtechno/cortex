import { expect, test } from "bun:test";
import type { Session } from "@cortex/shared";
import type { HostedApp } from "../apps/types.ts";
import type { Job } from "../schedule/types.ts";
import { buildInbox } from "./buildInbox.ts";

const chat = (id: string, status: Session["status"], updatedAt: string, extra: Partial<Session> = {}) =>
  ({ id, status, updatedAt, title: id, archived: false, ...extra }) as Session;
const job = (id: string, status: Job["status"]) => ({ id, name: id, status }) as Job;
const app = (id: string, status: HostedApp["status"]) => ({ id, name: id, status }) as HostedApp;

test("approvals, errors and proposals need the user; running chats are working", () => {
  const inbox = buildInbox({
    sessions: [chat("a", "WAITING_FOR_CONFIRMATION", "2026-01-02"), chat("b", "ERROR", "2026-01-02"), chat("c", "RUNNING", "2026-01-02")],
    jobs: [job("j1", "proposed"), job("j2", "approved")],
    apps: [app("x", "proposed"), app("y", "running")],
    since: null,
  });
  expect(inbox.needsYou.map((i) => i.key)).toEqual(["chat:a", "chat:b", "job:j1", "app:x"]);
  expect(inbox.working.map((i) => i.key)).toEqual(["chat:c"]);
  expect(inbox.working[0]).toMatchObject({ kind: "chat", status: "RUNNING" });
});

test("archived chats never show", () => {
  const inbox = buildInbox({ sessions: [chat("a", "ERROR", "2026-01-02", { archived: true })], jobs: [], apps: [], since: null });
  expect(inbox.needsYou).toEqual([]);
});

test("while you were away lists chats finished after the last visit, newest first, and nothing on a first visit", () => {
  const sessions = [chat("old", "FINISHED", "2026-01-01"), chat("a", "FINISHED", "2026-01-03"), chat("b", "FINISHED", "2026-01-04")];
  expect(buildInbox({ sessions, jobs: [], apps: [], since: "2026-01-02" }).away.map((i) => i.key)).toEqual(["chat:b", "chat:a"]);
  expect(buildInbox({ sessions, jobs: [], apps: [], since: null }).away).toEqual([]);
});
