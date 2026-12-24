// The provider form: an Ollama provider's empty fields are sent as none, so the server's defaults apply.
import { beforeAll, expect, test } from "bun:test";
import * as React from "react";
import { QueryClient } from "@tanstack/react-query";
import { useDom } from "./dom.ts";

const rtl = useDom();
let ProviderForm: typeof import("../src/components/ProviderForm.tsx").ProviderForm;

beforeAll(async () => {
  ({ ProviderForm } = await import("../src/components/ProviderForm.tsx"));
});

test("a new Ollama provider starts with empty options and sends none", async () => {
  const posted: { options?: object }[] = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") posted.push(JSON.parse(String(init.body)));
    const body = String(url).endsWith("/setup") ? { providers: 0, defaultModel: null, done: false, ollama: null, ollamaUrl: "http://localhost:11434" } : { provider: {}, models: { models: [] } };
    return Response.json(body);
  }) as never;
  const saved: unknown[] = [];
  const view = rtl.render(React.createElement(ProviderForm, { onSaved: (r) => saved.push(r) }), new QueryClient());
  expect((view.getByLabelText("Context window") as HTMLInputElement).value).toBe("");
  rtl.fireEvent.click(view.getByRole("button", { name: "Add provider" }));
  await rtl.waitFor(() => expect(saved).toHaveLength(1));
  expect(posted[0]!.options).toEqual({});
});
