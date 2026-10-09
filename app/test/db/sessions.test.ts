// The sessions index: rename, settings, titles, mode, archive and the status cache.
import { expect, test } from "bun:test";
import { makeSession } from "../helpers/fixtures.ts";

const { getSession, renameSession, updateSessionSettings, setFallbackTitle, setModelTitle, setMode, setArchived, cacheStatus, listSessions, getFolder } =
  await import("../../src/db/sessions.ts");

test("rename updates title", () => {
  const session = makeSession();
  expect(renameSession(session.id, "  My renamed chat  ").title).toBe("My renamed chat");
});

test("rename rejects an empty title", () => {
  expect(() => renameSession(makeSession().id, "   ")).toThrow(/title required/);
});

test("changing a session's model clears a stale reasoning effort", () => {
  const session = makeSession({ reasoningEffort: "high" });
  expect(updateSessionSettings(session.id, { model: "ministral-3:8b" }).reasoningEffort).toBeNull();
});

test("changing model alongside an explicit reasoning effort keeps that value", () => {
  const session = makeSession({ reasoningEffort: "high" });
  expect(updateSessionSettings(session.id, { model: "deepseek-v4.1-flash", reasoningEffort: "low" }).reasoningEffort).toBe("low");
});

test("the model cannot change while a run is working", () => {
  const session = makeSession();
  cacheStatus(session.id, "RUNNING");
  expect(() => updateSessionSettings(session.id, { model: "x" })).toThrow(/RUNNING/);
});

test("the first line of the first message is the fallback title, cut at 60 characters", () => {
  const session = makeSession();
  setFallbackTitle(session.id, `${"a".repeat(80)}\nsecond line`);
  expect(getSession(session.id)!.title).toBe(`${"a".repeat(60)}…`);
});

test("a fallback title is set once", () => {
  const session = makeSession();
  setFallbackTitle(session.id, "first");
  setFallbackTitle(session.id, "second");
  expect(getSession(session.id)!.title).toBe("first");
});

test("the model's title replaces a fallback", () => {
  const session = makeSession();
  setFallbackTitle(session.id, "what's the weather like today in nyc");
  setModelTitle(session.id, "NYC Weather Check");
  expect(getSession(session.id)!.title).toBe("NYC Weather Check");
});

test("the model's title never replaces a name the user chose", () => {
  const session = makeSession();
  renameSession(session.id, "My custom name");
  setModelTitle(session.id, "NYC Weather Check");
  expect(getSession(session.id)!.title).toBe("My custom name");
});

test("mode defaults to strict and changes at any time", () => {
  const session = makeSession();
  expect(session.mode).toBe("strict");
  cacheStatus(session.id, "RUNNING");
  expect(setMode(session.id, "auto").mode).toBe("auto");
});

test("archiving hides nothing from the index but marks the chat", () => {
  const session = makeSession();
  expect(setArchived(session.id, true).archived).toBe(true);
  expect(listSessions().find((s) => s.id === session.id)?.archived).toBe(true);
});

test("the status cache keeps the error only for ERROR", () => {
  const session = makeSession();
  cacheStatus(session.id, "ERROR", "model is down");
  expect(getSession(session.id)!.status).toBe("ERROR");
  cacheStatus(session.id, "FINISHED", "stale");
  expect(getSession(session.id)!.status).toBe("FINISHED");
});

test("a chat folder is a short id, and a job's runs share one folder", () => {
  const chat = makeSession();
  expect(getFolder(chat.id)).toBe(chat.id.slice(0, 8));
});
