// An outage over data already held keeps what is on screen, and a first load that failed recovers by itself.
import { afterEach, beforeAll, expect, test } from "bun:test";
import * as React from "react";
import { QueryClient } from "@tanstack/react-query";
import type { AuthState, JobLog, SetupState } from "@cortex/shared";
import { useDom } from "./dom.ts";

const rtl = useDom();
let Router: typeof import("react-router");
let client: typeof import("../src/lib/api.ts");
let AuthGate: typeof import("../src/components/AuthGate.tsx").AuthGate;
let JobLogTail: typeof import("../src/components/JobLog.tsx").JobLogTail;
let real: Pick<typeof import("../src/lib/api.ts").api, "auth" | "setup" | "jobLog">;

beforeAll(async () => {
  Router = await import("react-router");
  client = await import("../src/lib/api.ts");
  ({ AuthGate } = await import("../src/components/AuthGate.tsx"));
  ({ JobLogTail } = await import("../src/components/JobLog.tsx"));
  const { auth, setup, jobLog } = client.api;
  real = { auth, setup, jobLog };
});
afterEach(() => {
  rtl.cleanup();
  Object.assign(client.api, real);
});

const unreachable = async () => {
  throw new client.ApiError("Cortex is unreachable.");
};

function render(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = rtl.render(ui, qc);
  return { view, qc };
}

test("a failed check of the session leaves the page and what was typed in it", async () => {
  let up = true;
  client.api.auth = async () => (up ? ({ signedIn: true, firstLogin: false } as AuthState) : unreachable());
  client.api.setup = async () => (up ? ({ done: true } as SetupState) : unreachable());
  const routes = React.createElement(
    Router.Routes,
    null,
    React.createElement(Router.Route, { element: React.createElement(AuthGate) }, React.createElement(Router.Route, { path: "/", element: React.createElement("input", { "aria-label": "Skill" }) })),
  );
  const { view, qc } = render(routes);
  rtl.fireEvent.change(await view.findByLabelText("Skill"), { target: { value: "half a skill" } });

  up = false;
  await rtl.act(() => qc.refetchQueries());
  expect(qc.getQueryState(["auth"])?.status).toBe("error");
  expect((view.getByLabelText("Skill") as HTMLInputElement).value).toBe("half a skill");
});

test("a job's output stays while its log cannot be read again", async () => {
  client.api.jobLog = async () => ({ text: "compiled 12 files", from: 0, size: 17 }) as JobLog;
  const { view, qc } = render(React.createElement(JobLogTail, { id: "j1", running: false }));
  await view.findByText(/compiled 12 files/);
  client.api.jobLog = unreachable;
  await rtl.act(() => qc.refetchQueries());
  expect(view.container.textContent).toContain("compiled 12 files");
});
