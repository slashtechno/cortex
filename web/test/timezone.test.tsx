// The time zone setting: shows where the zone comes from, searches every zone with its offset, and offers the device's zone.
import { beforeAll, expect, test } from "bun:test";
import * as React from "react";
import { QueryClient } from "@tanstack/react-query";
import type { TimeZoneState } from "@cortex/shared";
import { useDom } from "./dom.ts";

const rtl = useDom();
let TimeZone: typeof import("../src/routes/settings/TimeZone.tsx").TimeZone;
let browserZone: typeof import("../src/lib/time.ts").browserZone;

beforeAll(async () => {
  ({ TimeZone } = await import("../src/routes/settings/TimeZone.tsx"));
  ({ browserZone } = await import("../src/lib/time.ts"));
});

test("the picker searches zones with their offsets, and one tap saves the device's zone", async () => {
  // A zone no test machine is in, so the device's differs.
  let state: TimeZoneState = { zone: "Pacific/Chatham", source: "server" };
  const puts: string[] = [];
  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    if (init?.method === "PUT") {
      const tz = (JSON.parse(String(init.body)) as { timeZone: string }).timeZone;
      puts.push(tz);
      state = { zone: tz, source: "saved" };
    }
    return Response.json(state);
  }) as never;
  const view = rtl.render(React.createElement(TimeZone), new QueryClient());
  await view.findByText("The server's zone until one is chosen.");

  const picker = view.getByRole("combobox", { name: "Time zone" });
  expect(picker.textContent).toContain("Pacific/Chatham");
  rtl.fireEvent.click(picker);
  const search = await view.findByRole("combobox", { name: "Search" });
  rtl.fireEvent.change(search, { target: { value: "tokyo" } });
  const tokyo = await view.findByRole("option", { name: /Asia\/Tokyo/ });
  expect(tokyo.textContent).toContain("UTC+09:00");
  rtl.fireEvent.click(tokyo);
  await view.findByText("Schedules, the times a model reads and every time shown use it.");
  expect(puts).toEqual(["Asia/Tokyo"]);

  rtl.fireEvent.click(view.getByRole("button", { name: `Use this device's zone (${browserZone()})` }));
  await rtl.waitFor(() => expect(puts).toEqual(["Asia/Tokyo", browserZone()]));
  await rtl.waitFor(() => expect(view.queryByRole("button", { name: /Use this device's zone/ })).toBeNull());
  view.unmount();
  // Opening the picker renders every zone (about 450) in happy-dom, which takes seconds on a shared CI runner.
}, 20_000);
