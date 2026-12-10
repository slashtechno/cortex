// The provider form: an Ollama provider's empty context window is sent as none, so the server's own applies.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { installDom } from "./dom.ts";

let dom: ReturnType<typeof installDom>;
let rtl: typeof import("@testing-library/react/pure");
let React: typeof import("react");
let Query: typeof import("@tanstack/react-query");
let ProviderForm: typeof import("../src/components/ProviderForm.tsx").ProviderForm;

beforeAll(async () => {
  dom = installDom();
  rtl = await import("@testing-library/react/pure");
  React = await import("react");
  Query = await import("@tanstack/react-query");
  ({ ProviderForm } = await import("../src/components/ProviderForm.tsx"));
});
const realFetch = globalThis.fetch;
afterAll(async () => {
  globalThis.fetch = realFetch;
  rtl.cleanup();
  await dom.uninstall();
});

test("a new Ollama provider starts with no context window and sends none", async () => {
  const posted: { options?: object }[] = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") posted.push(JSON.parse(String(init.body)));
    const body = String(url).endsWith("/setup") ? { providers: 0, defaultModel: null, done: false, ollama: null, ollamaUrl: "http://localhost:11434" } : { provider: {}, models: { models: [] } };
    return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  }) as never;
  const saved: unknown[] = [];
  const view = rtl.render(React.createElement(Query.QueryClientProvider, { client: new Query.QueryClient() }, React.createElement(ProviderForm, { onSaved: (r) => saved.push(r) })));
  expect((view.getByLabelText("Context window") as HTMLInputElement).value).toBe("");
  rtl.fireEvent.click(view.getByRole("button", { name: "Add provider" }));
  await rtl.waitFor(() => expect(saved).toHaveLength(1));
  expect(posted[0]!.options).toEqual({ keepAlive: "15m" });
});
