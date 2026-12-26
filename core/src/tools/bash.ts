// Runs a shell command in the task's folder. Long output keeps its end; a command still running after the time in Settings, Limits, or one asked to run in the background, becomes a job.
import { NOT_RUN } from "@cortex/shared";
import { z } from "zod";
import { PAGE_NOTE_CHARS, WRAP_CHARS } from "./wrap.ts";
import { afterStart } from "./job.ts";
import { defineTool } from "./spec.ts";

export const bash = (work: string) =>
  defineTool({
    name: "bash",
    description:
      "Run a bash command in the task's folder and return its output. The network is open. Python packages come through uv (uv run --with <package>, uv add); there is no pip. Long output keeps only its end. " +
      "A command that runs long continues as a background job, which job reads, waits for or stops. What a command leaves running with & stops when it ends. " +
      `A web app for the user to open lives in ${work}/apps/<name>, which outlives this task: write its code and data there, then start it with name. A server only this task checks is a background job.`,
    schema: z.object({
      command: z.string().min(1),
      background: z.boolean().optional().describe("Run as a background job and return at once"),
      timeout: z.number().positive().max(86_400).optional().describe("Seconds before it is stopped; no limit by default"),
      name: z
        .string()
        .min(1)
        .max(40)
        .optional()
        .describe(
          "Starts the command in that folder as an app, which must listen on 0.0.0.0 at $PORT. It runs again whenever the app restarts. The same name again replaces the app. Lowercase letters, digits and hyphens",
        ),
    }),
    gate: (a) => ({ kind: "shell", command: a.command }),
    async run(a, ctx) {
      const id = ctx.jobs.newId();
      if (a.name !== undefined) {
        const room = await ctx.jobs.makeRoom(ctx.task, a.name);
        if ("refused" in room) return { ok: false, output: `${NOT_RUN} ${room.refused}` };
        const app = await ctx.jobs.start(ctx.task, { id, command: a.command, cwd: ctx.cwd, app: room.app });
        return {
          ok: true,
          output: `${room.replaced ? `Replaced the earlier ${app.name}. ` : ""}Started app ${app.name} with PORT=${app.port}. It restarts if it exits; use job with app: "${app.name}" to read its output or stop it. ${await afterStart(app, ctx)}`,
          job: ctx.jobs.status(app),
          ...(room.replaced ? { jobs: [ctx.jobs.status(room.replaced)] } : {}),
        };
      }
      if (a.background) {
        const job = await ctx.jobs.start(ctx.task, { id, command: a.command, cwd: ctx.cwd, ...(a.timeout ? { timeoutSec: a.timeout } : {}) });
        return { ok: true, output: `Started background job ${job.id}. Its end arrives as a notice; use job to read its output, wait for it or stop it.`, job: ctx.jobs.status(job) };
      }
      const spillPath = `.cortex/out/${id}.log`;
      const startedAt = Date.now();
      const r = await ctx.box.exec(
        {
          id,
          command: a.command,
          cwd: ctx.cwd,
          owner: ctx.owner,
          env: ctx.jobs.env(ctx.task),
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
        const job = ctx.jobs.promoted(ctx.task, id, a.command, startedAt);
        const lines = [
          r.output.trimEnd() || "(no output yet)",
          `[Still running after ${Math.round(ctx.jobs.promoteAfterMs / 1000)} s, so it continues as background job ${job.id}. Its end arrives as a notice; use job to read, wait or stop. If it is a server for the user to open, stop it and start it with name.]`,
        ];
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
