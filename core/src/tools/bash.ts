// Runs a shell command in the task's folder. Long output keeps its end; a command still running after the time in Settings, Limits, or one asked to run in the background, becomes a job.
import { NOT_RUN } from "@cortex/shared";
import { z } from "zod";
import { PAGE_NOTE_CHARS, WRAP_CHARS } from "./wrap.ts";
import { defineTool } from "./spec.ts";
import { SecretRefused } from "../vault/index.ts";

export const bash = defineTool({
  name: "bash",
  description:
    "Run a bash command in the task's folder and return its output. The network is open. Python packages come through uv (uv run --with <package>, uv add); there is no pip. Output past 30 KB keeps only its end; the result names the file that holds all of it. " +
    "A command still running after the time set in Settings, Limits continues as a background job; set background for long work, and use job to read, wait for or stop one. " +
    "A server listening on 0.0.0.0 can be opened by the user from Tasks while it runs; to keep one running as an app, set name and port: it restarts by itself, and starting it again with the same name replaces it, to run changed code.",
  schema: z.object({
    command: z.string().min(1),
    background: z.boolean().optional().describe("Run as a background job and return at once"),
    timeout: z.number().positive().max(86_400).optional().describe("Seconds before it is stopped; no limit by default"),
    secrets: z.array(z.string().min(1).max(64)).max(20).optional().describe("Names of secrets the user stored, passed as environment variables to this command; never ask for a value"),
    name: z.string().min(1).max(40).optional().describe("App name: lowercase letters, digits and hyphens. Needs port"),
    port: z.number().int().min(1).max(65_535).optional().describe("The port the app listens on. Needs name"),
  }),
  gate: (a) => ({ kind: "shell", command: a.command, secrets: a.secrets ?? [] }),
  async run(a, ctx) {
    let env: Record<string, string> | undefined;
    if (a.secrets?.length) {
      try {
        const s = ctx.secrets.forShell(a.secrets);
        env = s.env;
        ctx.secrets.recordUse(s.ids, { taskId: ctx.task.id, tool: "bash", callId: ctx.callId });
      } catch (e) {
        if (e instanceof SecretRefused) return { ok: false, output: `${NOT_RUN} the command did not run. ${e.message}` };
        throw e;
      }
    }
    const id = ctx.jobs.newId();
    if ((a.name === undefined) !== (a.port === undefined)) return { ok: false, output: `${NOT_RUN} an app needs both name and port.` };
    if (a.name !== undefined && a.port !== undefined) {
      const room = await ctx.jobs.makeRoom(ctx.task.id, { name: a.name, port: a.port });
      if ("refused" in room) return { ok: false, output: `${NOT_RUN} ${room.refused}` };
      const { job } = await ctx.jobs.start(ctx.task, { id, command: a.command, cwd: ctx.cwd, ...(env ? { env } : {}), ...(a.secrets?.length ? { secrets: a.secrets } : {}) });
      const app = ctx.jobs.keep(job.id, { name: a.name, port: a.port }, ctx.task.id);
      return {
        ok: true,
        output: `${room.replaced ? `Replaced the earlier ${room.replaced}. ` : ""}Started app ${app.name} as job ${job.id}, on port ${app.port}. It restarts if it exits; use job to read its output or stop it. Tell the user it opens from ${app.name} at the top of this task. Give no localhost link: it does not open in their browser.`,
        job: ctx.jobs.status(app),
      };
    }
    if (a.background) {
      const { job } = await ctx.jobs.start(ctx.task, { id, command: a.command, cwd: ctx.cwd, ...(env ? { env } : {}), ...(a.timeout ? { timeoutSec: a.timeout } : {}) });
      const lines = [`Started background job ${job.id}. Its end arrives as a notice; use job to read its output, wait for it or stop it.`];
      return { ok: true, output: lines.join("\n"), job: ctx.jobs.status(job) };
    }
    const spillPath = `.cortex/out/${id}.log`;
    const startedAt = Date.now();
    const r = await ctx.box.exec(
      {
        id,
        command: a.command,
        cwd: ctx.cwd,
        owner: ctx.owner,
        ...(env ? { env } : {}),
        // The end of the output, as much as one result holds beside its notes; the full text goes to the spill file.
        keepBytes: Math.max(WRAP_CHARS, ctx.resultChars - PAGE_NOTE_CHARS),
        spillPath,
        promoteAfterMs: ctx.jobs.promoteAfterMs,
        scan: ".",
        ...(a.timeout ? { timeoutSec: a.timeout } : {}),
      },
      { signal: ctx.signal, onOutput: ctx.onOutput },
    );
    const files = r.filesChanged?.length ? { filesChanged: r.filesChanged } : {};
    if (r.promoted) {
      const { job } = ctx.jobs.promoted(ctx.task, id, a.command, startedAt);
      const lines = [
        r.output.trimEnd() || "(no output yet)",
        `[Still running after ${Math.round(ctx.jobs.promoteAfterMs / 1000)} s, so it continues as background job ${job.id}. Its end arrives as a notice; use job to read, wait or stop. If it is a server for the user to open, stop it and start it with name and port.]`,
      ].filter(Boolean);
      return { ok: true, output: lines.join("\n"), job: ctx.jobs.status(job), ...files };
    }
    const notes: string[] = [];
    if (r.spilled) notes.push(`[Only the end of the output is shown below: it was ${r.totalBytes} bytes. All of it is in ${spillPath}; search it with grep or read it in parts.]`);
    if (r.timedOut) notes.push(`[Stopped after ${a.timeout} s]`);
    else if (r.exitCode !== 0) notes.push(`[Exit code ${r.exitCode}]`);
    const output = [r.spilled ? notes.shift() : null, r.output.trimEnd() || "(no output)", ...notes].filter(Boolean).join("\n");
    return { ok: !r.timedOut && r.exitCode === 0, output, ...files };
  },
});
