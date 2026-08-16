import { Hono } from "hono";
import { describeAllTools } from "../tools/index.ts";

// Every tool that can reach the run loop right now — built-in, skill, MCP —
// for the Tools page. Not mode-filtered (mode only gates which of these a
// given session's calls are allowed to run, not whether the model sees
// them offered at all in "ask"/"dangerous" — see permissions/modes.ts).
// Chained (not `x.get(...)` statements) — Hono's RPC client only infers
// types for routes registered in one continuous expression like this.
export const toolsRoutes = new Hono().get("/tools", async (c) => c.json({ tools: await describeAllTools() }));
