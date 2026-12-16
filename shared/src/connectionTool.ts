// A connection's tool as the model calls it, mcp__<connection>__<tool>, built by core and read back by the web app.

/** A tool name the model can call: [a-zA-Z0-9_-], at most 64 characters. */
export const toolNameOf = (connection: string, tool: string) => `mcp__${connection}__${tool.replace(/[^a-zA-Z0-9_-]/g, "_")}`.slice(0, 64);

const NAME = /^mcp__(.+?)__(.+)$/;

/** The connection and tool a name came from; null for a built-in tool. */
export function connectionTool(name: string): { connection: string; tool: string } | null {
  const m = NAME.exec(name);
  return m ? { connection: m[1]!, tool: m[2]! } : null;
}
