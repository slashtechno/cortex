import { describe, expect, test } from "bun:test";
import { groupSessions, type SessionSummary } from "./groupSessions.ts";

const s = (id: string, jobId: string | null = null, status: SessionSummary["status"] = "FINISHED"): SessionSummary => ({
  id,
  title: id,
  status,
  updatedAt: "2026-01-01T00:00:00Z",
  jobId,
});
const ids = (rows: ReturnType<typeof groupSessions>) => rows.map((r) => (r.kind === "group" ? `group:${r.jobId}` : r.s.id));

describe("groupSessions", () => {
  test("a job's runs form one group at the position of its most recent run", () => {
    const rows = groupSessions([s("c1"), s("r1", "j"), s("c2"), s("r2", "j")], new Map());
    expect(ids(rows)).toEqual(["c1", "group:j", "c2"]);
    const group = rows[1];
    expect(group.kind === "group" && group.sessions.map((x) => x.id)).toEqual(["r1", "r2"]);
  });

  test("plain chats and recent job runs keep recency order", () => {
    const rows = groupSessions([s("r1", "j"), s("c1"), s("r2", "j"), s("c2")], new Map());
    expect(ids(rows)).toEqual(["group:j", "c1", "c2"]);
    expect(ids(groupSessions([s("c1"), s("r1", "j"), s("c2")], new Map()))).toEqual(["c1", "r1", "c2"]);
  });

  test("a job with one run stays a plain row", () => {
    const rows = groupSessions([s("r1", "j")], new Map());
    expect(rows).toEqual([{ kind: "session", s: s("r1", "j") }]);
  });

  test("group title is the job name, then the first run's title, then a default", () => {
    const named = groupSessions([s("a", "j"), s("b", "j")], new Map([["j", "Morning brief"]]));
    expect(named[0].kind === "group" && named[0].title).toBe("Morning brief");
    const untitled = groupSessions([{ ...s("a", "j"), title: null }, { ...s("b", "j"), title: null }], new Map());
    expect(untitled[0].kind === "group" && untitled[0].title).toBe("Scheduled job");
  });

  test("rows awaiting approval move to the top, each half keeping recency order", () => {
    const rows = groupSessions(
      [s("c1"), s("c2", null, "WAITING_FOR_CONFIRMATION"), s("r1", "j"), s("r2", "j", "WAITING_FOR_CONFIRMATION"), s("c3")],
      new Map()
    );
    expect(ids(rows)).toEqual(["c2", "group:j", "c1", "c3"]);
  });
});
