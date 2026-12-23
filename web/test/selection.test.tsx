// Select mode: the bar's select-all box, its count, quick picks by group, and a selection that keeps only rows still listed.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { installDom } from "./dom.ts";

let dom: ReturnType<typeof installDom>;
let rtl: typeof import("@testing-library/react/pure");
let React: typeof import("react");
let SelectionBar: typeof import("../src/components/SelectionBar.tsx").SelectionBar;
let useSelection: typeof import("../src/lib/selection.ts").useSelection;

beforeAll(async () => {
  dom = installDom();
  rtl = await import("@testing-library/react/pure");
  React = await import("react");
  ({ SelectionBar } = await import("../src/components/SelectionBar.tsx"));
  ({ useSelection } = await import("../src/lib/selection.ts"));
});
afterAll(async () => {
  rtl.cleanup();
  await dom.uninstall();
});

function Harness({ ids }: { ids: string[] }) {
  const s = useSelection(ids);
  React.useEffect(() => s.setOn(true), []);
  return React.createElement(
    "div",
    null,
    React.createElement(SelectionBar, {
      all: ids,
      selection: s,
      noun: "schedule",
      picks: [
        { label: "Done", ids: ids.slice(0, 2) },
        { label: "Paused", ids: [] },
      ],
      children: React.createElement("span", null, "actions"),
    }),
    React.createElement("p", { "data-testid": "picked" }, [...s.ids].join(",")),
  );
}

test("select all, a quick pick and a row leaving the list keep the count right; an empty group is hidden", () => {
  const view = rtl.render(React.createElement(Harness, { ids: ["a", "b", "c"] }));
  expect(view.getByText("Select schedules")).toBeTruthy();
  expect(view.queryByRole("button", { name: /Paused/ })).toBeNull();
  rtl.fireEvent.click(view.getByRole("checkbox", { name: "Select all" }));
  expect(view.getByText("3 schedules selected")).toBeTruthy();
  rtl.fireEvent.click(view.getByRole("button", { name: /Done/ }));
  expect(view.getByTestId("picked").textContent).toBe("a,b");
  expect(view.getByRole("button", { name: /Done/ }).getAttribute("aria-pressed")).toBe("true");
  view.rerender(React.createElement(Harness, { ids: ["b", "c"] }));
  expect(view.getByText("1 schedule selected")).toBeTruthy();
  rtl.fireEvent.click(view.getByRole("checkbox", { name: "Select all" }));
  rtl.fireEvent.click(view.getByRole("checkbox", { name: "Select none" }));
  expect(view.getByText("Select schedules")).toBeTruthy();
});
