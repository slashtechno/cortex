// Task search in the web app: snippets highlight only the server's marks, the palette opens a hit at its message, and @ in the composer links a task.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { MARK, type TaskHit, type SearchResult } from "@cortex/shared";
import { installDom } from "./dom.ts";

let dom: ReturnType<typeof installDom>;
let rtl: typeof import("@testing-library/react/pure");
let React: typeof import("react");
let Router: typeof import("react-router");
let Query: typeof import("@tanstack/react-query");
let snippetParts: typeof import("../src/components/Snippet.tsx").snippetParts;
let SearchPalette: typeof import("../src/components/SearchPalette.tsx").SearchPalette;
let Composer: typeof import("../src/components/Composer.tsx").Composer;
let Markdown: typeof import("../src/components/Markdown.tsx").Markdown;
let UserEntry: typeof import("../src/components/UserEntry.tsx").UserEntry;
let links: typeof import("../src/lib/taskLink.ts");
let Toast: typeof import("@base-ui/react/toast").Toast;

beforeAll(async () => {
  dom = installDom();
  rtl = await import("@testing-library/react/pure");
  React = await import("react");
  Router = await import("react-router");
  Query = await import("@tanstack/react-query");
  ({ snippetParts } = await import("../src/components/Snippet.tsx"));
  ({ SearchPalette } = await import("../src/components/SearchPalette.tsx"));
  ({ Composer } = await import("../src/components/Composer.tsx"));
  ({ Markdown } = await import("../src/components/Markdown.tsx"));
  ({ UserEntry } = await import("../src/components/UserEntry.tsx"));
  ({ Toast } = await import("@base-ui/react/toast"));
  links = await import("../src/lib/taskLink.ts");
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

const hit = (o: Partial<TaskHit>): TaskHit => ({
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

test("the palette lists projects, searches once typing pauses, scopes to the project, and Enter opens the highlighted task at its message or the project", async () => {
  const asked: string[] = [];
  const projects = [
    { id: "p_home", slug: "home", name: "Home", isHome: true, mode: "strict", model: null },
    { id: "p_garden", slug: "garden", name: "Garden", isHome: false, mode: "strict", model: null },
  ];
  globalThis.fetch = (async (url: string) => {
    if (String(url) === "/api/projects") return new Response(JSON.stringify(projects), { headers: { "content-type": "application/json" } });
    asked.push(String(url));
    const body: SearchResult = { hits: [hit({}), hit({ taskId: "t_2", taskTitle: "Sauce", projectId: "p_home", projectName: "Home", seq: null, role: null, snippet: "" })], semantic: "off" };
    return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  }) as never;
  const qc = new Query.QueryClient();
  const Where = () => {
    const l = Router.useLocation();
    return React.createElement("output", { "aria-label": "Where" }, l.pathname + l.search + l.hash);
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
  const input = await view.findByRole("combobox", { name: "Search tasks and projects" });
  await rtl.waitFor(() => expect(view.getAllByRole("option").map((o) => o.textContent)).toEqual(["GeneralProject", "GardenProject"]));
  rtl.fireEvent.change(input, { target: { value: "tomatoes" } });
  expect(asked).toEqual([]);
  await view.findByText("Tomatoes");
  expect(asked).toEqual(["/api/search?q=tomatoes"]);
  expect(view.getByText("tomatoes").tagName).toBe("MARK");
  expect(view.getAllByRole("option")[1]!.textContent).toContain("General");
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

  rtl.fireEvent.change(input, { target: { value: "gard" } });
  await rtl.waitFor(() => expect(view.getAllByRole("option")[0]!.textContent).toBe("GardenProject"));
  rtl.fireEvent.keyDown(input, { key: "Enter" });
  expect(view.getByLabelText("Where").textContent).toBe("/tasks?by=project&project=p_garden");
  view.unmount();
});

test("an @ after a space or at the start is a mention; a picked task becomes a Markdown link that reads back", () => {
  expect(links.mentionAt("see @tom", 8)).toEqual({ start: 4, query: "tom" });
  expect(links.mentionAt("@", 1)).toEqual({ start: 0, query: "" });
  expect(links.mentionAt("mail me@example.com", 19)).toBeNull();
  expect(links.mentionAt("@tom\nnext", 9)).toBeNull();
  const next = links.insertTaskLink("see @tom and", { start: 4 }, 8, { taskTitle: "Plan [v2]", taskId: "t_1" });
  expect(next.text).toBe("see [Plan \\[v2\\]](/t/t_1) and");
  expect(next.text.slice(0, next.caret)).toBe("see [Plan \\[v2\\]](/t/t_1) ");
  expect(links.splitTaskLinks(next.text)).toEqual([{ text: "see " }, { title: "Plan [v2]", path: "/t/t_1" }, { text: " and" }]);
  expect(links.taskPath("/t/t_1#4")).toBe("/t/t_1#4");
  expect(links.taskPath("/t/t_1/../x")).toBeNull();
  expect(links.markedTask(links.markTask("/t/t_1"))).toBe("/t/t_1");
  expect(links.markedTask("https://evil.example/t/t_1")).toBeNull();
});

const routed = (node: React.ReactNode) =>
  rtl.render(React.createElement(Query.QueryClientProvider, { client: new Query.QueryClient() }, React.createElement(Toast.Provider, null, React.createElement(Router.MemoryRouter, null, node))));

test("a task link opens in the app, in a reply and in the user's own message", async () => {
  const reply = routed(React.createElement(Markdown, { text: "From [Tomatoes](/t/t_1#4), and [a page](https://example.com)." }));
  await rtl.waitFor(() => expect(reply.getByText("Tomatoes").closest("a")?.getAttribute("href")).toBe("/t/t_1#4"));
  reply.unmount();
  const mine = routed(React.createElement(UserEntry, { text: "Like [Plan \\[v2\\]](/t/t_2) but *shorter*" }));
  expect(mine.getByText("Plan [v2]").closest("a")?.getAttribute("href")).toBe("/t/t_2");
  expect(mine.container.textContent).toContain("but *shorter*");
  mine.unmount();
});

test("typing @ in the composer finds tasks other than this one, and Enter inserts a link instead of sending", async () => {
  globalThis.fetch = (async (url: string) => {
    if (String(url) === "/api/projects") return new Response("[]", { headers: { "content-type": "application/json" } });
    const body: SearchResult = { hits: [hit({ taskId: "t_self", taskTitle: "This task" }), hit({})], semantic: "off" };
    return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  }) as never;
  const sent: string[] = [];
  const view = rtl.render(
    React.createElement(
      Query.QueryClientProvider,
      { client: new Query.QueryClient() },
      React.createElement(Router.MemoryRouter, null, React.createElement(Composer, { placeholder: "Reply", taskId: "t_self", onSend: async (t: string) => void sent.push(t) })),
    ),
  );
  const box = view.getByLabelText("Message") as HTMLTextAreaElement;
  rtl.fireEvent.change(box, { target: { value: "like @", selectionStart: 6 } });
  expect(view.getByText("Type to find a task to reference")).toBeTruthy();
  rtl.fireEvent.change(box, { target: { value: "like @tomat", selectionStart: 11 } });
  await view.findByText("Tomatoes");
  expect(view.queryByText("This task")).toBeNull();
  rtl.fireEvent.keyDown(box, { key: "Enter" });
  expect(box.value).toBe("like [Tomatoes](/t/t_1) ");
  expect(sent).toEqual([]);
  expect(view.queryByRole("listbox")).toBeNull();

  rtl.fireEvent.change(box, { target: { value: "like @tom", selectionStart: 9 } });
  await view.findByText("Tomatoes");
  rtl.fireEvent.keyDown(box, { key: "Escape" });
  expect(view.queryByText("Tomatoes")).toBeNull();
  expect(box.value).toBe("like @tom");
  view.unmount();
});
