import { Hono } from "hono";
import { describeAllTools } from "../tools/index.ts";

export const toolsRoutes = new Hono();

// Every tool that can reach the run loop right now — built-in, skill, MCP —
// for the Tools page. Not mode-filtered (mode only gates which of these a
// given session's calls are allowed to run, not whether the model sees
// them offered at all in "ask"/"dangerous" — see permissions/modes.ts).
toolsRoutes.get("/tools", async (c) => c.json({ tools: await describeAllTools() }));
