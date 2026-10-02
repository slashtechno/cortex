// Registers an MCP server entry for one test body and removes it afterwards, even on failure.
const { upsertMcpServer, removeMcpServer } = await import("../../src/mcp/registry.ts");

export async function withServer<T>(
  id: string,
  config: Parameters<typeof upsertMcpServer>[1],
  fn: (id: string) => Promise<T>
): Promise<T> {
  await removeMcpServer(id);
  try {
    await upsertMcpServer(id, config);
    return await fn(id);
  } finally {
    await removeMcpServer(id);
  }
}
