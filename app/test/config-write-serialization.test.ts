// Regression for a real production incident: firing many concurrent config writes (the MCP
// page's old "deselect all" — one PATCH per tool, all in flight together) let two writers'
// writeFile()+rename() calls interleave on the SAME shared tmp path, torn-writing a null byte
// into the middle of data/config.toml and breaking every subsequent loadConfig() call until
// manually repaired. updateConfigOverride/deleteConfigOverrideKey now serialize through a shared
// write queue (config/load.ts's serializeConfigWrite) and use a per-call unique tmp filename.
import { expect, test } from "bun:test";

const { updateConfigOverride, deleteConfigOverrideKey, loadConfig } = await import("../src/config/load.ts");

test("many concurrent updateConfigOverride calls never corrupt the override file", async () => {
  // 30 concurrent writers, each to its own key — before serialization this reliably produced a
  // truncated/corrupted TOML file under real filesystem timing; it's still probabilistic without
  // a fault-injecting fs, but the fix makes it not a race at all (writes are fully serialized),
  // so this should pass deterministically regardless of iteration count or scheduling.
  const ids = Array.from({ length: 30 }, (_, i) => `concurrent_test_${i}`);
  await Promise.all(
    ids.map((id) =>
      updateConfigOverride({
        mcp_servers: { [id]: { url: `https://mcp.example.com/${id}`, secrets: [], secretHeaders: {}, enabled: true } },
      })
    )
  );

  // The real assertion: the file is still valid TOML and readable at all (a torn/corrupted write
  // makes loadConfig() throw, which is exactly what broke production) — not caught here, allowed
  // to propagate and fail the test loudly.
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
