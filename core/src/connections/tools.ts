// The mcp__<service>__<tool> tools a project's tasks are offered, each gated by its connection's live row.
import { z } from "zod";
import { clip, toolNameOf, type ConnectionToolSummary } from "@cortex/shared";
import type { ConnectionTool, Store } from "../store/index.ts";
import { NeedsAuth, alwaysAsks, runsInAuto, type Connections as Port } from "../ports/connections.ts";
import { defineTool, type ToolSpec } from "../tools/index.ts";
import type { Access } from "./access.ts";

/** What Auto does with a call when the tool has no policy of its own; `always` asks whatever the policy. */
export const autoGate = (url: string, t: Pick<ConnectionTool, "name" | "readOnly" | "destructive" | "openWorld">): ConnectionToolSummary["gate"] =>
  alwaysAsks(url, t.name) ? "always" : t.readOnly || runsInAuto(url, t.name) ? "run" : t.destructive || t.openWorld ? "ask" : "review";

const DESCRIPTION_MAX = 1000;

export function createConnectionTools(o: { store: Store; port: Port; access: Access; callMs: () => number }) {
  const { store, port, access } = o;

  /** A connection tool's spec. Its gate reads the live row, so a policy change applies to the next call. */
  function spec(connectionId: string, tool: string, name: string, description: string, schema: Record<string, unknown>): ToolSpec {
    const service = store.connection(connectionId)?.name ?? "connection";
    return defineTool({
      name,
      // A server's description is capped so one cannot fill the prompt; the cut is marked and the connection still named.
      description: `${clip(description || tool, DESCRIPTION_MAX)} (through the ${service} connection)`,
      schema: z.record(z.string(), z.unknown()),
      parameters: schema.type === "object" ? schema : { type: "object", properties: {} },
      gate(args) {
        const t = store.connectionTools(connectionId).find((x) => x.name === tool);
        const c = store.connection(connectionId);
        // A tool the connection no longer lists is treated as one that may write.
        return {
          kind: "connection",
          summary: `${service}: ${tool}`,
          readOnly: t?.readOnly ?? false,
          destructive: t?.destructive ?? true,
          openWorld: t?.openWorld ?? true,
          policy: t?.policy ?? null,
          ...(c && alwaysAsks(c.url, tool) ? { always: true } : {}),
          ...(c && runsInAuto(c.url, tool) ? { own: true } : {}),
          args,
        };
      },
      async run(args, ctx) {
        const c = store.connection(connectionId);
        if (!c) return { ok: false, output: `The ${service} connection was removed.` };
        try {
          const r = await port.call(access.target(c), tool, args, ctx.signal, o.callMs());
          // Listing tools failed earlier, as at a start without a network; the call shows the server answers again.
          if (c.status === "error") store.setConnection(connectionId, { status: "ready", error: null });
          return r;
        } catch (e) {
          if (e instanceof NeedsAuth) store.setConnection(connectionId, { status: "needs_auth", error: e.message });
          throw e;
        }
      },
    });
  }

  return {
    spec,

    /** The tools a project's tasks are offered: every tool of each connection it offers, except denied ones. One whose sign-in lapsed keeps them, and a call says to sign in again. */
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
