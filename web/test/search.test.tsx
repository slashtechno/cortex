// Chat search in the web app: snippets highlight only the server's marks, and the palette searches as typing pauses and opens a hit at its message.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { MARK, type ChatHit, type SearchResult } from "@cortex/shared";
import { installDom } from "./dom.ts";

let dom: ReturnType<typeof installDom>;
let rtl: typeof import("@testing-library/react/pure");
let React: typeof import("react");
let Router: typeof import("react-router");
let Query: typeof import("@tanstack/react-query");
let snippetParts: typeof import("../src/components/Snippet.tsx").snippetParts;
let SearchPalette: typeof import("../src/components/SearchPalette.tsx").SearchPalette;

beforeAll(async () => {
  dom = installDom();
  rtl = await import("@testing-library/react/pure");
  React = await import("react");
  Router = await import("react-router");
  Query = await import("@tanstack/react-query");
  ({ snippetParts } = await import("../src/components/Snippet.tsx"));
  ({ SearchPalette } = await import("../src/components/SearchPalette.tsx"));
});
const realFetch = globalThis.fetch;
afterAll(async () => {
  globalThis.fetch = realFetch;
  rtl.cleanup();
  await dom.uninstall();
});

test("a snippet marks only what the server marked; a message's own brackets stay text", () => {
  expect(snippetParts(`see [link](/t/x) and ${MARK.open}tomatoes${MARK.close} here`)).toEqual([
    { text: "see [link](/t/x) and ", mark: false },
    { text: "tomatoes", mark: true },
    { text: " here", mark: false },
  ]);
  expect(snippetParts(`${MARK.open}open`)).toEqual([{ text: "open", mark: true }]);
  expect(snippetParts("plain")).toEqual([{ text: "plain", mark: false }]);
});

const hit = (o: Partial<ChatHit>): ChatHit => ({
  taskId: "t_1",
  taskTitle: "Tomatoes",
  projectId: "p_garden",
  projectName: "Garden",
  seq: 4,
  role: "user",
  at: Date.now(),
  snippet: `plant ${MARK.open}tomatoes${MARK.close} in May`,
  via: ["keyword"],
  ...o,
});

test("the palette searches once typing pauses, scopes to the project, and Enter opens the highlighted chat at its message", async () => {
  const asked: string[] = [];
  globalThis.fetch = (async (url: string) => {
    asked.push(String(url));
    const body: SearchResult = { hits: [hit({}), hit({ taskId: "t_2", taskTitle: "Sauce", seq: null, role: null, snippet: "" })], semantic: "off" };
    return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  }) as never;
  const qc = new Query.QueryClient();
  const Where = () => {
    const l = Router.useLocation();
    return React.createElement("output", { "aria-label": "Where" }, l.pathname + l.hash);
  };
  const view = rtl.render(
    React.createElement(
      Query.QueryClientProvider,
      { client: qc },
      React.createElement(
        Router.MemoryRouter,
        null,
        React.createElement(SearchPalette, { open: true, onOpenChange: () => {}, project: { id: "p_garden", name: "Garden" } }),
        React.createElement(Where),
      ),
    ),
  );
  const input = await view.findByRole("combobox", { name: "Search chats" });
  expect(view.getByText("Messages and replies in every project.")).toBeTruthy();
  rtl.fireEvent.change(input, { target: { value: "tomatoes" } });
  expect(asked).toEqual([]);
  await view.findByText("Tomatoes");
  expect(asked).toEqual(["/api/search?q=tomatoes"]);
  expect(view.getByText("tomatoes").tagName).toBe("MARK");
  expect(view.getAllByRole("option")[0]!.getAttribute("aria-selected")).toBe("true");

  rtl.fireEvent.click(view.getByRole("radio", { name: "Garden" }));
  await rtl.waitFor(() => expect(asked.at(-1)).toBe("/api/search?q=tomatoes&project=p_garden"));
  await rtl.waitFor(() => expect(qc.isFetching()).toBe(0));

  rtl.fireEvent.keyDown(input, { key: "ArrowDown" });
  expect(view.getAllByRole("option")[1]!.getAttribute("aria-selected")).toBe("true");
  expect(input.getAttribute("aria-activedescendant")).toBe(view.getAllByRole("option")[1]!.id);
  rtl.fireEvent.keyDown(input, { key: "ArrowUp" });
  rtl.fireEvent.keyDown(input, { key: "Enter" });
  expect(view.getByLabelText("Where").textContent).toBe("/t/t_1#4");
  view.unmount();
});
