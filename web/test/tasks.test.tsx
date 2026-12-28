// Tasks by state: a child's apps and commands count on its parent's row, and staged work needs the user.
import { beforeAll, expect, test } from "bun:test";
import * as React from "react";
import { QueryClient } from "@tanstack/react-query";
import type { JobSummary, NeedsYou, ProjectSummary, TaskSummary } from "@cortex/shared";
import { byActivity } from "../src/lib/ownership.ts";
import { useDom } from "./dom.ts";

const rtl = useDom();
let Tasks: typeof import("../src/routes/Tasks.tsx").Tasks;

beforeAll(async () => {
  ({ Tasks } = await import("../src/routes/Tasks.tsx"));
});

const task = (id: string, o: Partial<TaskSummary> = {}): TaskSummary => ({
  id,
  projectId: "p_home",
  kind: "chat",
  parentId: null,
  scheduleId: null,
  title: id,
  status: "done",
  updatedAt: 1,
  mode: "strict",
  browser: null,
  providerId: null,
  model: "m",
  userWrote: true,
  ...o,
});

test("a child's command shows on its parent's row, and a task with calls waiting is under Needs you", () => {
  const qc = new QueryClient({ defaultOptions: { queries: { enabled: false, retry: false } } });
  const projects: ProjectSummary[] = [{ id: "p_home", slug: "home", name: "Uncategorized", mode: "strict", model: null, createdAt: 0 }];
  qc.setQueryData(["projects"], projects);
  // A scheduled run the user never wrote in shows only while it waits for them.
  const unanswered = { kind: "scheduled", userWrote: false } as const;
  qc.setQueryData(["tasks"], [task("t_parent"), task("t_child", { parentId: "t_parent" }), task("t_staged", unanswered), task("t_routine", unanswered)]);
  qc.setQueryData(["jobs"], [{ id: "j_1", taskId: "t_child", command: "bun build", startedAt: 1 }] satisfies JobSummary[]);
  qc.setQueryData(["apps"], []);
  qc.setQueryData(["needs"], {
    tasks: [{ taskId: "t_staged", title: "t_staged", count: 1, since: 1 }],
    failed: [],
    schedules: [],
    suggested: { memories: 0, skills: 0, schedules: 0 },
  } satisfies NeedsYou);

  const r = rtl.render(React.createElement(Tasks), qc);
  const section = (name: string) => r.getByRole("region", { name });
  expect(section("Needs you").textContent).toContain("t_staged");
  expect(section("Recent").textContent).toContain("t_parent");
  expect(section("Recent").textContent).toContain("bun build");
  // The finished child sits behind a fold under its parent.
  expect(section("Recent").textContent).not.toContain("t_child");
  rtl.fireEvent.click(r.getByText("1 finished child task"));
  expect(section("Recent").textContent).toContain("t_child");
  expect(r.container.textContent).not.toContain("t_routine");
  r.unmount();
});

test("in select mode a row is picked instead of opened, and a project takes the place of its picked tasks", () => {
  const qc = new QueryClient({ defaultOptions: { queries: { enabled: false, retry: false } } });
  const project = (id: string): ProjectSummary => ({ id, slug: id, name: id, mode: "strict", model: null, createdAt: 0 });
  qc.setQueryData(["projects"], [project("p_home"), project("p_garden")]);
  qc.setQueryData(["tasks"], [task("t_home"), task("t_beds", { projectId: "p_garden" })]);
  const r = rtl.render(React.createElement(Tasks), qc);
  rtl.fireEvent.click(r.getByRole("radio", { name: "By project" }));
  rtl.fireEvent.click(r.getByRole("button", { name: "Select" }));
  rtl.fireEvent.click(r.getByText("t_home"));
  rtl.fireEvent.click(r.getByText("t_beds"));
  expect(r.getByText("2 items selected")).toBeTruthy();
  rtl.fireEvent.click(r.getByRole("checkbox", { name: "Select p_garden and its tasks" }));
  expect(r.getByText("2 items selected")).toBeTruthy();
  expect(r.getByRole("checkbox", { name: "Select t_beds" }).getAttribute("aria-checked")).toBe("true");
  rtl.fireEvent.click(r.getByRole("button", { name: "Delete" }));
  expect(r.getByRole("alertdialog").textContent).toContain("Delete 1 project and 1 task");
  r.unmount();
});

test("the group in use is first, Uncategorized included, and a scheduled run no list shows moves nothing", () => {
  const p = (id: string, createdAt: number): ProjectSummary => ({ id, slug: id, name: id, mode: "strict", model: null, createdAt });
  const projects = [p("p_home", 0), p("p_old", 1), p("p_new", 5), p("p_quiet", 2)];
  const tasks = [
    task("t_run", { projectId: "p_quiet", kind: "scheduled", userWrote: false, updatedAt: 20 }),
    task("t_child", { projectId: "p_quiet", kind: "child", parentId: "t_run", updatedAt: 21 }),
    task("t_home", { updatedAt: 9 }),
    task("t_old", { projectId: "p_old", updatedAt: 3 }),
  ];
  expect(byActivity(projects, tasks).map((x) => x.id)).toEqual(["p_home", "p_new", "p_old", "p_quiet"]);
});
