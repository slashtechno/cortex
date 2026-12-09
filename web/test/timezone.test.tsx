// The time zone setting: shows where the zone comes from, searches every zone with its offset, and offers the device's zone.
import { afterAll, beforeAll, expect, test } from "bun:test";
import type { TimeZoneState } from "@cortex/shared";
import { installDom } from "./dom.ts";

let dom: ReturnType<typeof installDom>;
let rtl: typeof import("@testing-library/react/pure");
let React: typeof import("react");
let Query: typeof import("@tanstack/react-query");
let TimeZone: typeof import("../src/routes/settings/TimeZone.tsx").TimeZone;
let browserZone: typeof import("../src/lib/time.ts").browserZone;

beforeAll(async () => {
  dom = installDom();
  rtl = await import("@testing-library/react/pure");
  React = await import("react");
  Query = await import("@tanstack/react-query");
  ({ TimeZone } = await import("../src/routes/settings/TimeZone.tsx"));
  ({ browserZone } = await import("../src/lib/time.ts"));
});
const realFetch = globalThis.fetch;
afterAll(async () => {
  globalThis.fetch = realFetch;
  rtl.cleanup();
  await dom.uninstall();
});

test("the picker searches zones with their offsets, and one tap saves the device's zone", async () => {
  // A zone no test machine is in, so the device's differs.
  let state: TimeZoneState = { zone: "Pacific/Chatham", saved: null, source: "server" };
  const puts: string[] = [];
  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    if (init?.method === "PUT") {
      const tz = (JSON.parse(String(init.body)) as { timeZone: string }).timeZone;
      puts.push(tz);
      state = { zone: tz, saved: tz, source: "saved" };
    }
    return new Response(JSON.stringify(state), { headers: { "content-type": "application/json" } });
  }) as never;
  const qc = new Query.QueryClient();
  const view = rtl.render(React.createElement(Query.QueryClientProvider, { client: qc }, React.createElement(TimeZone)));
  await view.findByText("The server's zone until one is chosen.");

  const picker = view.getByRole("combobox", { name: "Time zone" });
  expect(picker.textContent).toContain("Pacific/Chatham");
  rtl.fireEvent.click(picker);
  const search = await view.findByRole("combobox", { name: "Search" });
  rtl.fireEvent.change(search, { target: { value: "tokyo" } });
  const tokyo = await view.findByRole("option", { name: /Asia\/Tokyo/ });
  expect(tokyo.textContent).toContain("UTC+09:00");
  rtl.fireEvent.click(tokyo);
  await view.findByText("Schedules, Home, the time a model is told and every time shown use it.");
  expect(puts).toEqual(["Asia/Tokyo"]);

  rtl.fireEvent.click(view.getByRole("button", { name: `Use this device's zone (${browserZone()})` }));
  await rtl.waitFor(() => expect(puts).toEqual(["Asia/Tokyo", browserZone()]));
  await rtl.waitFor(() => expect(view.queryByRole("button", { name: /Use this device's zone/ })).toBeNull());
  view.unmount();
  // Opening the picker renders every zone (about 450) in happy-dom, which takes seconds on a shared CI runner.
}, 20_000);
