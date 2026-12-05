// Runs a shell command in the task's folder. Long output keeps its end; the whole text goes to a file the model can read.
import { z } from "zod";
import { defineTool } from "./spec.ts";

const KEEP_BYTES = 30_000;
const DEFAULT_TIMEOUT_SEC = 600;

export const bash = defineTool({
  name: "bash",
  description:
    "Run a bash command in the task's folder and return its combined output. Output past 30 KB keeps only its end, and the full text is saved to a file named in the result. The network is open.",
  schema: z.object({
    command: z.string().min(1).describe("The command to run"),
    timeout: z.number().positive().max(86_400).optional().describe(`Seconds before the command is stopped (default ${DEFAULT_TIMEOUT_SEC})`),
  }),
  gate: (a) => ({ kind: "shell", summary: a.command }),
  async run(a, ctx) {
    const spillPath = `.cortex/out/${ctx.executionId}.log`;
    const r = await ctx.box.exec(
      { id: ctx.executionId, command: a.command, cwd: ctx.cwd, owner: ctx.owner, timeoutSec: a.timeout ?? DEFAULT_TIMEOUT_SEC, keepBytes: KEEP_BYTES, spillPath },
      { signal: ctx.signal, onOutput: ctx.onOutput },
    );
    const notes: string[] = [];
    if (r.spilled) notes.push(`[Output was ${r.totalBytes} bytes; only the end is shown. Full output: ${spillPath}]`);
    if (r.timedOut) notes.push(`[Stopped after ${a.timeout ?? DEFAULT_TIMEOUT_SEC} s]`);
    else if (r.exitCode !== 0) notes.push(`[Exit code ${r.exitCode}]`);
    const output = [r.spilled ? notes.shift() : null, r.output.trimEnd() || "(no output)", ...notes].filter(Boolean).join("\n");
    return { ok: !r.timedOut && r.exitCode === 0, output };
  },
});
