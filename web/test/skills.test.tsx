// Settings, Memories & skills: the list finds skills by any word of their name or description, and gains a search field past eight.
import { beforeAll, expect, test } from "bun:test";
import * as React from "react";
import { QueryClient } from "@tanstack/react-query";
import type { SkillSummary } from "@cortex/shared";
import { useDom } from "./dom.ts";

const rtl = useDom();
let mod: typeof import("../src/routes/settings/Skills.tsx");

beforeAll(async () => {
  mod = await import("../src/routes/settings/Skills.tsx");
});

const skill = (name: string, description: string): SkillSummary => ({ name, description, files: 1, bytes: 100, updatedAt: Date.now() });

test("a long list gains a search field that narrows it; a short one has none", async () => {
  const render = (skills: SkillSummary[]) => rtl.render(React.createElement(mod.SkillList, { skills }));
  const short = render([skill("a", "one"), skill("b", "two")]);
  expect(short.queryByLabelText("Search skills")).toBeNull();
  expect(short.getByText("a").closest("a")?.getAttribute("href")).toBe("/settings/memories/skills/a");
  short.unmount();

  const long = render(Array.from({ length: 9 }, (_, i) => skill(`s${i}`, i === 4 ? "Triage the inbox" : "Other")));
  rtl.fireEvent.change(long.getByLabelText("Search skills"), { target: { value: "inbox" } });
  expect(long.container.querySelectorAll("a")).toHaveLength(1);
  rtl.fireEvent.change(long.getByLabelText("Search skills"), { target: { value: "zzz" } });
  expect(long.container.textContent).toContain("No skill matches");
  long.unmount();
});

test("an unsaved skill is still there after leaving the editor, until it is discarded", () => {
  const open = () => rtl.render(React.createElement(mod.SkillEditor), new QueryClient());
  const box = (v: ReturnType<typeof open>) => v.getByLabelText("SKILL.md") as HTMLTextAreaElement;
  let view = open();
  const blank = box(view).value;
  rtl.fireEvent.change(box(view), { target: { value: "half a skill" } });
  view.unmount();

  view = open();
  expect(box(view).value).toBe("half a skill");
  rtl.fireEvent.click(view.getByText("Discard"));
  expect(box(view).value).toBe(blank);
  view.unmount();
});
