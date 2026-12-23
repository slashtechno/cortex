// A connection's tool as the model calls it, mcp__<connection>__<tool>, built by core and read back by the web app.

/** A tool name the model can call: [a-zA-Z0-9_-], at most 64 characters. */
export const toolNameOf = (connection: string, tool: string) => `mcp__${connection}__${tool.replace(/[^a-zA-Z0-9_-]/g, "_")}`.slice(0, 64);

const NAME = /^mcp__(.+?)__(.+)$/;

/** The connection and tool a name came from; null for a built-in tool. */
export function connectionTool(name: string): { connection: string; tool: string } | null {
  const m = NAME.exec(name);
  return m ? { connection: m[1]!, tool: m[2]! } : null;
}

/** `tool`, a name or a rule's pattern, once connection `from` is called `to`; null when it is not one of `from`'s. `names`: every connection, since one may be named like the start of another. */
export function renamedTool(tool: string, from: { name: string; tools: string[] }, to: string, names: string[]): string | null {
  const prefix = toolNameOf(from.name, "");
  if (!tool.startsWith(prefix) || names.some((n) => n.length > from.name.length && tool.startsWith(toolNameOf(n, "")))) return null;
  // A long name is cut short, so it is made again from the whole one.
  const whole = from.tools.find((t) => toolNameOf(from.name, t) === tool);
  return toolNameOf(to, whole ?? "") + (whole === undefined ? tool.slice(prefix.length) : "");
}
