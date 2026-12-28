// The built-in tools, by name. A run whose tools differ from its task's latest context.set appends a new one.
import { bash } from "./bash.ts";
import { read } from "./read.ts";
import { write } from "./write.ts";
import { edit } from "./edit.ts";
import { job } from "./job.ts";
import { agent } from "./agent.ts";
import { webFetch, webSearch } from "./web.ts";
import { forget, searchMemories, remember } from "./memories.ts";
import { readTask, searchTasks } from "./search.ts";
import { skillWrite } from "./skill.ts";
import { schedule, scheduleEdit } from "./schedule.ts";
import { messageTask } from "./message.ts";
import { browser } from "./browser.ts";
export { userBrowser, type OtherBrowser } from "./browser.ts";
import type { ToolSpec } from "./spec.ts";

export type { ToolSpec, ToolContext, ToolResult, ToolServices, ContinuedChild, ChildOrder } from "./spec.ts";
export { toToolDef, defineTool } from "./spec.ts";

/** `work`: the workspace's path in the box. */
export const builtinTools = (work = "/work"): Map<string, ToolSpec> =>
  new Map(
    [bash(work), read, write, edit, job, agent, webSearch, webFetch, browser, schedule, scheduleEdit, remember, forget, searchMemories, searchTasks, readTask, messageTask, skillWrite].map((t) => [
      t.name,
      t,
    ]),
  );
