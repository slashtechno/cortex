// The built-in tools, by name. A task freezes the list it was offered in its first context.set.
import { bash } from "./bash.ts";
import { read } from "./read.ts";
import { write } from "./write.ts";
import { edit } from "./edit.ts";
import { job } from "./job.ts";
import { agent } from "./agent.ts";
import { webFetch, webSearch } from "./web.ts";
import { forget, memorySearch, remember } from "./memory.ts";
import { searchChats } from "./search.ts";
import { skillWrite } from "./skill.ts";
import { post } from "./post.ts";
import { wake } from "./wake.ts";
import { browser } from "./browser.ts";
import type { ToolSpec } from "./spec.ts";

export type { ToolSpec, ToolContext, ToolResult, GateInfo, ToolServices } from "./spec.ts";
export { toToolDef, defineTool } from "./spec.ts";

export const builtinTools = (): Map<string, ToolSpec> =>
  new Map([bash, read, write, edit, job, agent, webSearch, webFetch, browser, wake, remember, forget, memorySearch, searchChats, skillWrite, post].map((t) => [t.name, t]));
