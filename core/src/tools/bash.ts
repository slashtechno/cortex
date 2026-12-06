// Runs a shell command in the task's folder. Long output keeps its end; a command still running after the time in Settings, Limits, or one asked to run in the background, becomes a job.
import { z } from "zod";
import { defineTool } from "./spec.ts";
import { SecretRefused } from "../vault/index.ts";

// The end of the output the box returns; the full text goes to the spill file.
const KEEP_BYTES = 30_000;

export const bash = defineTool({
  name: "bash",
  description:
    "Run a bash command in the task's folder and return its combined output. Output past 30 KB keeps only its end, and the full text is saved to a file named in the result. " +
    "A command still running after the time set in Settings, Limits keeps running as a background job, and the result names it. Set background to true for servers and long work; use the job tool to read, wait for or stop a job. The network is open. " +
    "To use a secret the user stored (an API token), name it in secrets and read it as an environment variable; never ask for its value. " +
    "A server listening on 0.0.0.0 can be opened by the user at once, from the ports list in Activity, for as long as its process runs. " +
    "To keep one running as a named app, set name and port: it runs in the background, restarts if it exits or the box restarts, and stops after the app lifetime in Settings.",
  schema: z.object({
    command: z.string().min(1).describe("The command to run"),
    background: z.boolean().optional().describe("Start it as a background job and return at once"),
    timeout: z.number().positive().max(86_400).optional().describe("Seconds before the command is stopped (default: no limit)"),
    secrets: z.array(z.string().min(1).max(64)).max(20).optional().describe("Names of secrets to pass as environment variables, only for this command"),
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
        if (e instanceof SecretRefused) return { ok: false, output: `NOT RUN: the command did not run. ${e.message}` };
        throw e;
      }
    }
    const id = ctx.jobs.newId();
    if ((a.name === undefined) !== (a.port === undefined)) return { ok: false, output: "NOT RUN: an app needs both name and port." };
    if (a.name !== undefined && a.port !== undefined) {
      const refused = ctx.jobs.checkApp({ name: a.name, port: a.port });
      if (refused) return { ok: false, output: `NOT RUN: ${refused}` };
      const { job } = await ctx.jobs.start(ctx.task, { id, command: a.command, cwd: ctx.cwd, ...(env ? { env } : {}), ...(a.secrets?.length ? { secrets: a.secrets } : {}) });
      const app = ctx.jobs.keep(job.id, { name: a.name, port: a.port });
      return {
        ok: true,
        output: `Started app ${app.name} as job ${job.id}, on port ${app.port}. It restarts if it exits and is listed under Apps in Activity, where the user opens it. Use job to read its output or stop it.`,
        job: ctx.jobs.status(app),
      };
    }
    if (a.background) {
      const { job, warning } = await ctx.jobs.start(ctx.task, { id, command: a.command, cwd: ctx.cwd, ...(env ? { env } : {}), ...(a.timeout ? { timeoutSec: a.timeout } : {}) });
      const lines = [`Started background job ${job.id}. Its end arrives as a notice; use job to read its output, wait for it or stop it.`, warning].filter(Boolean);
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
        keepBytes: KEEP_BYTES,
        spillPath,
        promoteAfterMs: ctx.jobs.promoteAfterMs,
        scan: ".",
        ...(a.timeout ? { timeoutSec: a.timeout } : {}),
      },
      { signal: ctx.signal, onOutput: ctx.onOutput },
    );
    const files = r.filesChanged?.length ? { filesChanged: r.filesChanged } : {};
    if (r.promoted) {
      const { job, warning } = ctx.jobs.promoted(ctx.task, id, a.command, startedAt);
      const lines = [
        r.output.trimEnd() || "(no output yet)",
        `[Still running after ${Math.round(ctx.jobs.promoteAfterMs / 1000)} s, so it continues as background job ${job.id}. Its end arrives as a notice; use job to read, wait or stop.]`,
        warning,
      ].filter(Boolean);
      return { ok: true, output: lines.join("\n"), job: ctx.jobs.status(job), ...files };
    }
    const notes: string[] = [];
    if (r.spilled) notes.push(`[Output was ${r.totalBytes} bytes; only the end is shown. Full output: ${spillPath}]`);
    if (r.timedOut) notes.push(`[Stopped after ${a.timeout} s]`);
    else if (r.exitCode !== 0) notes.push(`[Exit code ${r.exitCode}]`);
    const output = [r.spilled ? notes.shift() : null, r.output.trimEnd() || "(no output)", ...notes].filter(Boolean).join("\n");
    return { ok: !r.timedOut && r.exitCode === 0, output, ...files };
  },
});
