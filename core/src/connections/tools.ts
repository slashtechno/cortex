// The mcp__<service>__<tool> tools a project's tasks are offered, each gated by its connection's live row.
import { z } from "zod";
import type { ConnectionToolSummary } from "@cortex/shared";
import type { ConnectionTool, Store } from "../store/index.ts";
import { NeedsAuth, alwaysAsks, type Connections as Port } from "../ports/connections.ts";
import { defineTool, type ToolSpec } from "../tools/index.ts";
import type { Access } from "./access.ts";

/** A tool name the model can call: [a-zA-Z0-9_-], at most 64 characters. */
export const toolNameOf = (service: string, tool: string) => `mcp__${service}__${tool.replace(/[^a-zA-Z0-9_-]/g, "_")}`.slice(0, 64);

/** What Auto does with a call when the tool has no policy of its own; `always` asks whatever the policy. */
export const autoGate = (t: Pick<ConnectionTool, "readOnly" | "destructive" | "openWorld">, always = false): ConnectionToolSummary["gate"] =>
  always ? "always" : t.readOnly ? "run" : t.destructive || t.openWorld ? "ask" : "review";

export function createConnectionTools(o: { store: Store; port: Port; access: Access }) {
  const { store, port, access } = o;

  /** A connection tool's spec. Its gate reads the live row, so a policy change applies to the next call. */
  function spec(connectionId: string, tool: string, name: string, description: string, schema: Record<string, unknown>): ToolSpec {
    const service = store.connection(connectionId)?.name ?? "connection";
    return defineTool({
      name,
      description: `${description || tool} (through the ${service} connection)`.slice(0, 1024),
      schema: z.record(z.string(), z.unknown()),
      parameters: schema.type === "object" ? schema : { type: "object", properties: {} },
      gate(args) {
        const t = store.connectionTools(connectionId).find((x) => x.name === tool);
        const c = store.connection(connectionId);
        // A tool the connection no longer lists is treated as one that may write.
        return {
          kind: "connection",
          service,
          tool,
          readOnly: t?.readOnly ?? false,
          destructive: t?.destructive ?? true,
          openWorld: t?.openWorld ?? true,
          policy: t?.policy ?? null,
          ...(c && alwaysAsks(c.url, tool) ? { always: true } : {}),
          args,
        };
      },
      async run(args, ctx) {
        const c = store.connection(connectionId);
        if (!c) return { ok: false, output: `The ${service} connection was removed.` };
        try {
          await access.check(c);
          return await port.call(access.target(c), tool, args, ctx.signal);
        } catch (e) {
          if (e instanceof NeedsAuth) store.setConnection(connectionId, { status: "needs_auth", error: e.message });
          throw e;
        }
      },
    });
  }

  return {
    spec,

    /** The tools a project's tasks are offered: every tool of each ready connection it offers, except denied ones. */
    toolsFor(projectId: string): ToolSpec[] {
      const out: ToolSpec[] = [];
      const seen = new Set<string>();
      for (const c of store.projectConnections(projectId))
        for (const t of store.connectionTools(c.id)) {
          const name = toolNameOf(c.name, t.name);
          if (t.policy === "deny" || seen.has(name)) continue;
          seen.add(name);
          out.push(spec(c.id, t.name, name, t.description, t.schema));
        }
      return out;
    },
  };
}
