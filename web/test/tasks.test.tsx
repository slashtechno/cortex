// Tasks by state: a child's ports count on its parent's row, ports no task owns are listed apart, and staged work needs the user.
import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Activity, NeedsYou, ProjectSummary, TaskSummary } from "@cortex/shared";
import { installDom } from "./dom.ts";

let dom: ReturnType<typeof installDom>;
let rtl: typeof import("@testing-library/react/pure");
let React: typeof import("react");
let Router: typeof import("react-router");
let Query: typeof import("@tanstack/react-query");
let Toast: typeof import("@base-ui/react/toast").Toast;
let Tasks: typeof import("../src/routes/Tasks.tsx").Tasks;

beforeAll(async () => {
  dom = installDom();
  rtl = await import("@testing-library/react/pure");
  React = await import("react");
  Router = await import("react-router");
  Query = await import("@tanstack/react-query");
  ({ Toast } = await import("@base-ui/react/toast"));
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
const listener = (port: number, taskId: string | null) => ({ port, address: "0.0.0.0", taskId, jobId: null, url: `http://box:${port}` });

test("a child's port shows on its parent's row, a port with no task is listed apart, and a task with calls waiting is under Needs you", () => {
  const qc = new Query.QueryClient({ defaultOptions: { queries: { enabled: false, retry: false } } });
  const projects: ProjectSummary[] = [{ id: "p_home", slug: "home", name: "Home", isHome: true, mode: "strict", model: null }];
  qc.setQueryData(["projects"], projects);
  // A scheduled run the user never wrote in shows only while it waits for them.
  const unanswered = { kind: "scheduled", userWrote: false } as const;
  qc.setQueryData(["tasks"], [task("t_parent"), task("t_child", { parentId: "t_parent" }), task("t_staged", unanswered), task("t_routine", unanswered)]);
  qc.setQueryData(["activity"], { jobs: [], listeners: [listener(3000, "t_child"), listener(4000, null)] } satisfies Activity);
  qc.setQueryData(["apps"], []);
  qc.setQueryData(["needs"], {
    tasks: [{ taskId: "t_staged", title: "t_staged", count: 1, since: 1 }],
    failed: [],
    schedules: [],
    suggested: { notes: 0, skills: 0, schedules: 0 },
  } satisfies NeedsYou);

  const r = rtl.render(
    React.createElement(Query.QueryClientProvider, { client: qc }, React.createElement(Toast.Provider, null, React.createElement(Router.MemoryRouter, null, React.createElement(Tasks)))),
  );
  const section = (name: string) => r.getByRole("region", { name });
  expect(section("Needs you").textContent).toContain("t_staged");
  expect(section("Recent").textContent).toContain("t_parent");
  expect(section("Recent").textContent).toContain("port 3000");
  // The finished child sits behind a fold under its parent.
  expect(section("Recent").textContent).not.toContain("t_child");
  rtl.fireEvent.click(r.getByText("1 finished child task"));
  expect(section("Recent").textContent).toContain("t_child");
  expect(r.container.textContent).not.toContain("t_routine");
  expect(section("Other ports and jobs").textContent).toContain("port 4000");
  r.unmount();
});

test("in select mode a row is picked instead of opened, and a project takes the place of its picked tasks", () => {
  const qc = new Query.QueryClient({ defaultOptions: { queries: { enabled: false, retry: false } } });
  const project = (id: string, isHome = false): ProjectSummary => ({ id, slug: id, name: id, isHome, mode: "strict", model: null });
  qc.setQueryData(["projects"], [project("p_home", true), project("p_garden")]);
  qc.setQueryData(["tasks"], [task("t_home"), task("t_beds", { projectId: "p_garden" })]);
  const r = rtl.render(
    React.createElement(Query.QueryClientProvider, { client: qc }, React.createElement(Toast.Provider, null, React.createElement(Router.MemoryRouter, null, React.createElement(Tasks)))),
  );
  rtl.fireEvent.click(r.getByRole("tab", { name: "By project" }));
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
