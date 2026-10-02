import { Hono } from "hono";
import { describeAllTools } from "../tools/index.ts";

// Every tool that can reach the run loop: built-in, skill and MCP. `safe` reflects each tool's
// trust tier, not a per-session filter.
export const toolsRoutes = new Hono().get("/tools", async (c) => c.json({ tools: await describeAllTools() }));
