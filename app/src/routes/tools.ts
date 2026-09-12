import { Hono } from "hono";
import { describeAllTools } from "../tools/index.ts";

// Every tool that can reach the run loop right now — built-in, skill, MCP —
// for the Tools page. Every session sees the full list under the three-tier
// model (see permissions/tiers.ts); `safe` here just reflects each tool's
// trust tier ("sandboxed" vs. "egress"), not a per-session filter.
// Chained (not `x.get(...)` statements) — Hono's RPC client only infers
// types for routes registered in one continuous expression like this.
export const toolsRoutes = new Hono().get("/tools", async (c) => c.json({ tools: await describeAllTools() }));
