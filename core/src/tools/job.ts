// Lists, reads, waits for and stops the task's background jobs; starts, stops and deletes any task's app by name.
import { z } from "zod";
import type { Job } from "../store/index.ts";
import { defineTool, type ToolContext } from "./spec.ts";

const WAIT_DEFAULT = 60;
const CHANGES = ["stop", "start", "delete"];

const appLine = (j: Job, ctx: ToolContext) =>
  `App ${j.name} (job ${j.id}) on port ${j.port}, ${j.state === "running" ? "running" : "stopped"}, ${j.taskId === ctx.task.id ? "from this task" : `from task "${ctx.jobs.titleOf(j)}"`}.`;

export const job = defineTool({
  name: "job",
  description:
    "Manage background jobs and apps: list this task's jobs and every app; read a job's new output since the last read, wait until it ends, or stop it; start, stop or delete an app by name, any task's, and read this task's own app. Deleting an app keeps its files.",
  schema: z.object({
    action: z.enum(["list", "read", "wait", "stop", "start", "delete"]),
    id: z.string().optional().describe("This task's job id, such as j_k3x9m2pa"),
    app: z.string().optional().describe("An app's name, for stop, start and delete, and read for this task's own"),
    from: z.number().int().min(0).optional().describe("read: byte offset to start from instead of the last read"),
    timeout: z.number().positive().max(600).optional().describe(`wait: seconds to wait (default ${WAIT_DEFAULT})`),
  }),
  replay: "safe",
  // Changing an app by name may reach another task's, so it goes through the gate; the task's own jobs by id do not.
  gate: (a) => (a.app && CHANGES.includes(a.action) ? { kind: "app", summary: `${a.action} app ${a.app}` } : null),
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
        // A log may hold what a command given secrets printed, so only the app's own task reads it.
        if (!mine) return { ok: false, output: `App ${j.name} belongs to task "${jobs.titleOf(j)}"; only that task reads its output. The user sees it under Tasks, Apps.` };
        const r = await jobs.read(task, j.id, a.from);
        const more = r.next < r.size ? ` ${r.size - r.next} more bytes; read again from ${r.next} to continue.` : "";
        return { ok: true, output: `${r.text || "(no new output)"}\n[${appLine(r.job, ctx)} Bytes ${r.from}-${r.next} of ${r.size}.${more}]` };
      }
      if (a.action === "stop") {
        const s = await jobs.stop(j.id, mine ? "model" : "task");
        return { ok: s?.state !== "running", output: s ? appLine(s, ctx) : `No app named ${a.app}.` };
      }
      if (a.action === "start") {
        const s = await jobs.startApp(j.id);
        return { ok: s?.state === "running", output: s ? `Started. ${appLine(s, ctx)}` : `No app named ${a.app}.` };
      }
      if (a.action === "delete") {
        await jobs.deleteApp(j.id);
        return { ok: true, output: `Deleted app ${j.name}; its files stay in its task's folder.` };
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
    const j = await jobs.stop(a.id, "model", task);
    if (!j) return { ok: false, output: `No job ${a.id}.` };
    return { ok: j.state !== "running", output: jobs.describe(j), ...(j.state !== "running" ? { jobs: [jobs.status(j)] } : {}) };
  },
});
