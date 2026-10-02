// Concurrent config writes are serialized, so the override file is never torn or corrupted.
import { afterAll, expect, test } from "bun:test";

const { updateConfigOverride, deleteConfigOverrideKey, loadConfig } = await import("../../src/config/load.ts");

const WRITTEN_IDS = [
  ...Array.from({ length: 30 }, (_, i) => `concurrent_test_${i}`),
  "concurrent_delete_test",
  "concurrent_delete_test_2",
  "concurrent_delete_test_3",
];
afterAll(async () => {
  for (const id of WRITTEN_IDS) await deleteConfigOverrideKey("mcp_servers", id);
});

test("many concurrent updateConfigOverride calls never corrupt the override file", async () => {
  const ids = Array.from({ length: 30 }, (_, i) => `concurrent_test_${i}`);
  await Promise.all(
    ids.map((id) =>
      updateConfigOverride({
        mcp_servers: { [id]: { url: `https://mcp.example.com/${id}`, secrets: [], secretHeaders: {}, enabled: true } },
      })
    )
  );

  // A corrupted file makes loadConfig() throw.
  const cfg = await loadConfig();
  for (const id of ids) {
    expect(cfg.mcp_servers?.[id]?.url).toBe(`https://mcp.example.com/${id}`);
  }
});

test("a concurrent write and delete against the same section don't corrupt the file either", async () => {
  await updateConfigOverride({ mcp_servers: { concurrent_delete_test: { url: "https://mcp.example.com/x" } } });
  await Promise.all([
    updateConfigOverride({ mcp_servers: { concurrent_delete_test_2: { url: "https://mcp.example.com/y" } } }),
    deleteConfigOverrideKey("mcp_servers", "concurrent_delete_test"),
    updateConfigOverride({ mcp_servers: { concurrent_delete_test_3: { url: "https://mcp.example.com/z" } } }),
  ]);

  const cfg = await loadConfig();
  expect(cfg.mcp_servers?.concurrent_delete_test).toBeUndefined();
  expect(cfg.mcp_servers?.concurrent_delete_test_2?.url).toBe("https://mcp.example.com/y");
  expect(cfg.mcp_servers?.concurrent_delete_test_3?.url).toBe("https://mcp.example.com/z");
});
