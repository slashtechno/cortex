// Saves the files a tool result carries in the task's folder, so the agent can open them by path.
import { posix } from "node:path";
import type { Box, GivenFile } from "../ports/box.ts";
import { fileName, saveFree } from "../tools/saveFile.ts";

const FOLDER = ".cortex/files";

/** One line a file, saying where it is or that it could not be saved. */
export async function saveGiven(box: Box, cwd: string, files: GivenFile[], fileBytes: number): Promise<string[]> {
  const lines: string[] = [];
  for (const f of files) {
    const name = fileName(f.name, f.type);
    if (f.data.length > fileBytes) {
      lines.push(`[${name} was not saved: it is larger than ${fileBytes / 1024 ** 2} MB (Settings, Limits).]`);
      continue;
    }
    lines.push(
      await saveFree(box, posix.join(cwd, FOLDER), name, new Blob([f.data])).then(
        (saved) => `[Saved to ${posix.relative(cwd, saved.path)}, ${saved.size} bytes]`,
        (e) => `[${name} could not be saved: ${e instanceof Error ? e.message : e}]`,
      ),
    );
  }
  return lines;
}
