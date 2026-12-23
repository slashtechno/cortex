// Settings, Memory & skills: the list finds skills by any word of their name or description, and gains a search field past eight.
import { afterAll, beforeAll, expect, test } from "bun:test";
import type { SkillSummary } from "@cortex/shared";
import { installDom } from "./dom.ts";

let dom: ReturnType<typeof installDom>;
let rtl: typeof import("@testing-library/react/pure");
let React: typeof import("react");
let Router: typeof import("react-router");
let mod: typeof import("../src/routes/settings/Skills.tsx");

beforeAll(async () => {
  dom = installDom();
  rtl = await import("@testing-library/react/pure");
  React = await import("react");
  Router = await import("react-router");
  mod = await import("../src/routes/settings/Skills.tsx");
});
afterAll(async () => {
  rtl.cleanup();
  await dom.uninstall();
});

const skill = (name: string, description: string): SkillSummary => ({ name, description, files: 1, bytes: 100, updatedAt: Date.now() });

test("search matches every word against the name and description", () => {
  const all = [skill("weekly-report", "Write the Friday summary"), skill("pdf", "Fill and merge PDF forms")];
  expect(mod.filterSkills(all, "").map((s) => s.name)).toEqual(["weekly-report", "pdf"]);
  expect(mod.filterSkills(all, "friday WEEKLY").map((s) => s.name)).toEqual(["weekly-report"]);
  expect(mod.filterSkills(all, "merge forms").map((s) => s.name)).toEqual(["pdf"]);
  expect(mod.filterSkills(all, "nothing")).toEqual([]);
});

test("a long list gains a search field that narrows it; a short one has none", async () => {
  const render = (skills: SkillSummary[]) => rtl.render(React.createElement(Router.MemoryRouter, null, React.createElement(mod.SkillList, { skills })));
  const short = render([skill("a", "one"), skill("b", "two")]);
  expect(short.queryByLabelText("Search skills")).toBeNull();
  expect(short.getByText("a").closest("a")?.getAttribute("href")).toBe("/settings/skills/a");
  short.unmount();

  const long = render(Array.from({ length: 9 }, (_, i) => skill(`s${i}`, i === 4 ? "Triage the inbox" : "Other")));
  rtl.fireEvent.change(long.getByLabelText("Search skills"), { target: { value: "inbox" } });
  expect(long.container.querySelectorAll("a")).toHaveLength(1);
  rtl.fireEvent.change(long.getByLabelText("Search skills"), { target: { value: "zzz" } });
  expect(long.container.textContent).toContain("No skill matches");
  long.unmount();
});
