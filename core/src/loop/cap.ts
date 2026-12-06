// Caps a tool result before it enters the log, so one result cannot fill a small model's window; the full text stays in the task folder.
import { CHARS_PER_TOKEN } from "@cortex/shared";
import type { Box } from "../ports/box.ts";

/** One tool result may take at most this share of the model's window. */
export const RESULT_SHARE = 0.25;
/** And at most this many characters, whatever the window. */
export const RESULT_CHARS = 60_000;

export const resultLimit = (window: number) => Math.min(RESULT_CHARS, Math.floor(RESULT_SHARE * window * CHARS_PER_TOKEN));

/** Saved lines longer than this are wrapped, so `read`'s line paging works on one-line JSON or minified HTML. */
export const WRAP_CHARS = 2000;

/** Wraps long lines at `WRAP_CHARS`, never between the halves of a surrogate pair. */
export function wrapLines(text: string): string {
  return text
    .split("\n")
    .map((line) => {
      if (line.length <= WRAP_CHARS) return line;
      const parts: string[] = [];
      for (let i = 0; i < line.length; ) {
        let end = Math.min(i + WRAP_CHARS, line.length);
        if (end < line.length && /[\uDC00-\uDFFF]/.test(line[end]!)) end--;
        parts.push(line.slice(i, end));
        i = end;
      }
      return parts.join("\n");
    })
    .join("\n");
}

/** The result as it is when it fits; else its start and a note naming the file, next to bash's spilled output, that holds all of it. */
export async function capResult(box: Box, output: string, o: { cwd: string; executionId: string; limit: number }): Promise<string> {
  if (output.length <= o.limit) return output;
  const path = `.cortex/out/${o.executionId}.txt`;
  const kept = await box.fs({ op: "write", cwd: o.cwd, path, content: wrapLines(output) }).then(
    () => true,
    () => false,
  );
  const where = kept ? `; the full output is in ${path} (long lines wrapped). Read it in parts with read and offset` : "; the rest could not be saved";
  return `${output.slice(0, o.limit)}\n[Output cut at ${o.limit} of ${output.length} characters${where}.]`;
}
