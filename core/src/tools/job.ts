// Lists, reads, waits for and stops the task's background jobs; starts, stops and deletes any task's app by name.
import { z } from "zod";
import type { Job } from "../store/index.ts";
import { defineTool, type ToolContext } from "./spec.ts";

const WAIT_DEFAULT = 60;
const CHANGES = ["stop", "start", "delete"];

const appLine = (j: Job, ctx: ToolContext) => {
  const from = j.taskId === ctx.task.id ? "from this task" : j.taskId ? `from task "${ctx.jobs.titleOf(j)}"` : "whose task was deleted";
  return `App ${j.name} (job ${j.id}) in ${ctx.jobs.folderOf(j)} on port ${j.port}, ${j.state === "running" ? "running" : "stopped"}, ${from}.`;
};

/** What to do about an app just started: tell the user where it opens, or fix it when nothing answers on its port. */
export async function afterStart(j: Job, ctx: ToolContext): Promise<string> {
  if ((await ctx.jobs.answers(j, ctx.signal)) !== false)
    return `Tell the user it opens from ${j.name} ${j.taskId === ctx.task.id ? "at the top of this task" : "under Tasks"}. Give no localhost link: it does not open in their browser.`;
  if (ctx.jobs.appByName(j.name!)?.id !== j.id) return "It was deleted meanwhile, by the user or another task.";
  const { text } = await ctx.jobs.peek(j.id);
  return `It does not open yet: nothing listens on 0.0.0.0:${j.port}, its $PORT. It runs in ${ctx.jobs.folderOf(j)}. Output so far:\n${text.trimEnd() || "(none)"}`;
}

export const job = defineTool({
  name: "job",
  description: "List this task's background jobs and every app; read new output of, wait for or stop a job by id; read, start, stop or delete an app by name.",
  schema: z.object({
    action: z.enum(["list", "read", "wait", "stop", "start", "delete"]),
    id: z.string().optional().describe("This task's job id, such as j_k3x9m2pa"),
    app: z.string().optional().describe("An app's name, instead of id"),
    from: z.number().int().min(0).optional().describe("read: byte offset to start from instead of the last read"),
    timeout: z.number().positive().max(600).optional().describe(`wait: seconds to wait (default ${WAIT_DEFAULT})`),
  }),
  replay: "safe",
  // An app is changed by name only, so the change goes through the gate; the task's own jobs by id do not.
  gate(a, at) {
    if (!a.app || !CHANGES.includes(a.action)) return null;
    const app = a.action === "delete" ? at.app?.(a.app) : null;
    // Its data goes with it, so one this task did not make is judged like anything else the user keeps.
    return app && !at.own?.(app.taskId) ? { kind: "kept", summary: "Delete an app another task made, with its files", args: { app: app.name } } : { kind: "app" };
  },
  async run(a, ctx) {
    const { jobs, task } = ctx;
    if (a.action === "list") {
      const own = jobs.list(task).filter((j) => !j.keep);
      const apps = jobs.apps();
      if (!own.length && !apps.length) return { ok: true, output: "This task has no jobs, and there are no apps." };
      return { ok: true, output: [...own.map((j) => `${jobs.describe(j)} Command: ${j.command}`), ...apps.map((j) => `${appLine(j, ctx)} Command: ${j.command}`)].join("\n") };
    }
    if (a.app !== undefined) {
      const j = jobs.appByName(a.app);
      if (!j) return { ok: false, output: `No app named ${a.app}. Use job with action "list" to see them.` };
      const mine = j.taskId === task.id;
      if (a.action === "read") {
        const r = mine ? await jobs.read(task, j.id, a.from) : await jobs.peek(j.id, a.from);
        const more = r.next < r.size ? ` ${r.size - r.next} more bytes; read again from ${r.next} to continue.` : "";
        return { ok: true, output: `${r.text || "(no new output)"}\n[${appLine(r.job, ctx)} Bytes ${r.from}-${r.next} of ${r.size}.${more}]` };
      }
      if (a.action === "stop") {
        const s = await jobs.stop(j.id, mine ? "model" : "task");
        return { ok: s?.state !== "running", output: s ? appLine(s, ctx) : `No app named ${a.app}.`, ...(s ? { jobs: [jobs.status(s)] } : {}) };
      }
      if (a.action === "start") {
        const s = await jobs.startApp(j.id);
        return { ok: s?.state === "running", output: s ? `Started. ${appLine(s, ctx)} ${await afterStart(s, ctx)}` : `No app named ${a.app}.`, ...(s ? { jobs: [jobs.status(s)] } : {}) };
      }
      if (a.action === "delete") {
        const ended = await jobs.deleteApp(j.id, mine ? "model" : "task");
        return { ok: true, output: `Deleted app ${j.name}; its folder is in Trash.`, ...(ended ? { jobs: [jobs.status(ended)] } : {}) };
      }
      return { ok: false, output: `"${a.action}" takes a job id: wait is for this task's jobs.` };
    }
    if (!a.id) return { ok: false, output: `Give the job id, or app for an app, for "${a.action}".` };
    if (a.action === "start" || a.action === "delete") return { ok: false, output: `"${a.action}" is for apps: give app with its name.` };
    if (a.action === "read") {
      const r = await jobs.read(task, a.id, a.from);
      const ended = r.job.state !== "running" ? { jobs: [jobs.status(r.job)] } : {};
      const more = r.next < r.size ? ` ${r.size - r.next} more bytes; read again to continue.` : "";
      return { ok: true, output: `${r.text || "(no new output)"}\n[${jobs.describe(r.job)} Bytes ${r.from}-${r.next} of ${r.size}.${more}]`, ...ended };
    }
    if (a.action === "wait") {
      const j = await jobs.wait(task, a.id, (a.timeout ?? WAIT_DEFAULT) * 1000, ctx.signal);
      if (j.state === "running") return { ok: true, output: `${jobs.describe(j)} Still running after waiting ${a.timeout ?? WAIT_DEFAULT} s.` };
      const r = await jobs.read(task, a.id);
      return { ok: true, output: `${jobs.describe(j)}\n${r.text.trimEnd() || "(no new output)"}`, jobs: [jobs.status(j)] };
    }
    const app = jobs.apps().find((x) => x.id === a.id);
    if (app) return { ok: false, output: `Job ${a.id} is the app ${app.name}: give app with its name instead of id.` };
    const j = await jobs.stop(a.id, "model", task);
    if (!j) return { ok: false, output: `No job ${a.id}.` };
    return { ok: j.state !== "running", output: jobs.describe(j), ...(j.state !== "running" ? { jobs: [jobs.status(j)] } : {}) };
  },
});
