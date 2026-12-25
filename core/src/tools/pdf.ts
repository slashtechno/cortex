// A PDF's text, extracted in the box into a file beside long tool output, so it is read and searched as any text file.
import { posix } from "node:path";
import type { ToolContext } from "./spec.ts";

export const isPdfName = (name: string) => /\.pdf$/i.test(name);

const TIMEOUT_SEC = 60;

/** The file its text is in, relative to the task's folder. `path` is relative to the workspace. */
export async function pdfText(ctx: ToolContext, path: string): Promise<string> {
  const text = `.cortex/out/${ctx.executionId}.txt`;
  const r = await ctx.box.exec(
    {
      id: ctx.executionId,
      // The names go in as variables, so neither can be read as part of the command.
      command: 'mkdir -p .cortex/out && pdftotext -layout "$PDF" "$TEXT"',
      cwd: ctx.cwd,
      owner: ctx.owner,
      env: { PDF: `./${posix.relative(ctx.cwd, path)}`, TEXT: text },
      timeoutSec: TIMEOUT_SEC,
      keepBytes: 500,
    },
    { signal: ctx.signal },
  );
  const failed = r.timedOut ? `took longer than ${TIMEOUT_SEC} s` : r.exitCode !== 0 ? r.output.trim() || `pdftotext exited with ${r.exitCode}` : null;
  if (failed) throw new Error(`The text of ${posix.basename(path)} could not be extracted: ${failed}`);
  return text;
}
