// A connection's tool as the model calls it, mcp__<slug>__<tool>, built by core and read back by the web app.

/** A tool name the model can call: [a-zA-Z0-9_-], at most 64 characters. */
export const toolNameOf = (slug: string, tool: string) => `mcp__${slug}__${tool.replace(/[^a-zA-Z0-9_-]/g, "_")}`.slice(0, 64);

const NAME = /^mcp__(.+?)__(.+)$/;

/** What a tool name, or a rule's pattern, says of its connection; `name` is what the user calls it. */
export type ConnectionTool = { slug: string; name: string; tool: string };

/** The connection and tool a name came from; null for a built-in tool. One missing from `all`, as after it was removed, goes by its slug. */
export function connectionTool(tool: string, all: readonly { slug: string; name: string }[] = []): ConnectionTool | null {
  // The longest slug, since one may be the start of another.
  const [c] = all.filter((x) => tool.startsWith(toolNameOf(x.slug, ""))).sort((a, b) => b.slug.length - a.slug.length);
  if (c) return { slug: c.slug, name: c.name, tool: tool.slice(toolNameOf(c.slug, "").length) };
  const m = NAME.exec(tool);
  return m ? { slug: m[1]!, name: m[1]!, tool: m[2]! } : null;
}
