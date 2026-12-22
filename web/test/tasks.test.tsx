// Tasks by state: a child's ports count on its parent's row, ports no task owns are listed apart, and staged work needs the user.
import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Activity, NeedsYou, ProjectSummary, TaskSummary } from "@cortex/shared";
import { installDom } from "./dom.ts";

let dom: ReturnType<typeof installDom>;
let rtl: typeof import("@testing-library/react/pure");
let React: typeof import("react");
let Router: typeof import("react-router");
let Query: typeof import("@tanstack/react-query");
let Tasks: typeof import("../src/routes/Tasks.tsx").Tasks;

beforeAll(async () => {
  dom = installDom();
  rtl = await import("@testing-library/react/pure");
  React = await import("react");
  Router = await import("react-router");
  Query = await import("@tanstack/react-query");
  ({ Tasks } = await import("../src/routes/Tasks.tsx"));
});
afterAll(async () => {
  rtl.cleanup();
  await dom.uninstall();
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
const listener = (port: number, taskId: string | null) => ({ port, address: "0.0.0.0", pid: null, taskId, jobId: null, url: `http://box:${port}` });

test("a child's port shows on its parent's row, a port with no task is listed apart, and a task with calls waiting is under Needs you", () => {
  const qc = new Query.QueryClient({ defaultOptions: { queries: { enabled: false, retry: false } } });
  const projects: ProjectSummary[] = [{ id: "p_home", slug: "home", name: "Home", isHome: true, mode: "strict", model: null }];
  qc.setQueryData(["projects"], projects);
  // A scheduled run the user never wrote in shows only while it waits for them.
  const unanswered = { kind: "scheduled", userWrote: false } as const;
  qc.setQueryData(["tasks"], [task("t_parent"), task("t_child", { parentId: "t_parent" }), task("t_staged", unanswered), task("t_routine", unanswered)]);
  qc.setQueryData(["activity"], { live: [], jobs: [], recent: [], listeners: [listener(3000, "t_child"), listener(4000, null)] } satisfies Activity);
  qc.setQueryData(["apps"], []);
  qc.setQueryData(["needs"], {
    tasks: [{ taskId: "t_staged", title: "t_staged", count: 1, since: 1 }],
    failed: [],
    schedules: [],
    suggested: { notes: 0, skills: 0, schedules: 0 },
  } satisfies NeedsYou);

  const r = rtl.render(React.createElement(Query.QueryClientProvider, { client: qc }, React.createElement(Router.MemoryRouter, null, React.createElement(Tasks))));
  const section = (name: string) => r.getByRole("region", { name });
  expect(section("Needs you").textContent).toContain("t_staged");
  expect(section("Recent").textContent).toContain("t_parent");
  expect(section("Recent").textContent).toContain("port 3000");
  expect(section("Recent").textContent).not.toContain("t_child");
  expect(r.container.textContent).not.toContain("t_routine");
  expect(section("Other ports and jobs").textContent).toContain("port 4000");
  r.unmount();
});
