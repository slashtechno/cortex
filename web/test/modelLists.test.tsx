// Model lists load per provider: a slow server holds back only its own group, and a chosen model is never called removed while lists load.
import { afterAll, beforeAll, expect, test } from "bun:test";
import type { ProviderModels, ProviderSummary } from "@cortex/shared";
import { installDom } from "./dom.ts";

let dom: ReturnType<typeof installDom>;
let rtl: typeof import("@testing-library/react/pure");
let React: typeof import("react");
let Query: typeof import("@tanstack/react-query");
let picker: typeof import("../src/components/ModelPicker.tsx");

beforeAll(async () => {
  dom = installDom();
  rtl = await import("@testing-library/react/pure");
  React = await import("react");
  Query = await import("@tanstack/react-query");
  picker = await import("../src/components/ModelPicker.tsx");
});
const realFetch = globalThis.fetch;
afterAll(async () => {
  globalThis.fetch = realFetch;
  rtl.cleanup();
  await dom.uninstall();
});

const provider = (id: string, name: string): ProviderSummary => ({ id, kind: "ollama", name, url: `http://${id}.test`, hasKey: false, options: {} });
const list = (id: string, name: string, models: string[]): ProviderModels => ({ providerId: id, providerName: name, kind: "ollama", models: models.map((m) => ({ id: m })) });
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
const chosen = { providerId: "p_cloud", model: "glm" };
const fallback = (lists: Parameters<typeof picker.pickerGroups>[0]) => picker.pickerGroups(lists, chosen).find((g) => g.options.some((o) => o.label === "glm"));

test("a chosen model shows under its provider while lists load; removed only when the provider is gone, unlisted only when its list answered", () => {
  expect(fallback(undefined)).toEqual({ label: "", options: [expect.not.objectContaining({ detail: expect.anything() })] });
  const pending = { ...list("p_cloud", "Cloud", []), pending: true };
  expect(fallback([pending])).toEqual({ label: "Cloud", options: [expect.not.objectContaining({ detail: expect.anything() })] });
  expect(fallback([{ ...list("p_cloud", "Cloud", []), error: "no answer" }])!.options[0]!.detail).toBeUndefined();
  expect(fallback([list("p_cloud", "Cloud", ["other"])])).toMatchObject({ label: "Cloud", options: [{ detail: "Not listed by the server now" }] });
  expect(fallback([list("p_local", "Local", ["gemma"])])!.label).toBe("Removed provider");
});

test("each provider's group arrives on its own; a slow one stays pending without holding back the rest", async () => {
  globalThis.fetch = (async (url: string) => {
    if (url === "/api/providers") return json([provider("p_local", "Local"), provider("p_away", "Away")]);
    if (url === "/api/providers/p_local/models") return json(list("p_local", "Local", ["gemma"]));
    return new Promise<never>(() => {});
  }) as never;
  const qc = new Query.QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: React.ReactNode }) => React.createElement(Query.QueryClientProvider, { client: qc }, children);
  const { result, unmount } = rtl.renderHook(() => picker.useModelLists(), { wrapper });
  await rtl.waitFor(() => expect(result.current.data?.find((l) => l.providerId === "p_local")?.models).toHaveLength(1));
  expect(result.current.data?.find((l) => l.providerId === "p_away")).toMatchObject({ providerName: "Away", pending: true });
  expect(picker.modelGroups(result.current.data!).map((g) => g.label)).toEqual(["Local"]);
  unmount();
  qc.clear();
});
