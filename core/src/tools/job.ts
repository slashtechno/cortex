// Lists, reads, waits for and stops the task's background jobs.
import { z } from "zod";
import { defineTool } from "./spec.ts";

const WAIT_DEFAULT = 60;

export const job = defineTool({
  name: "job",
  description:
    'Manage this task\'s background jobs. action "list" shows them; "read" returns new output since the last read (or from a byte offset); "wait" waits until the job ends or timeout seconds pass; "stop" stops it.',
  schema: z.object({
    action: z.enum(["list", "read", "wait", "stop"]),
    id: z.string().optional().describe("The job id, such as j_k3x9m2pa (not needed for list)"),
    from: z.number().int().min(0).optional().describe("read: byte offset to start from instead of the last read"),
    timeout: z.number().positive().max(600).optional().describe(`wait: seconds to wait (default ${WAIT_DEFAULT})`),
  }),
  replay: "safe",
  gate: () => null,
  async run(a, ctx) {
    const { jobs, task } = ctx;
    if (a.action === "list") {
      const list = jobs.list(task);
      if (!list.length) return { ok: true, output: "This task has no jobs." };
      return { ok: true, output: list.map((j) => `${jobs.describe(j)} Command: ${j.command}`).join("\n") };
    }
    if (!a.id) return { ok: false, output: `Give the job id for "${a.action}".` };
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
