// Runs pdftotext in exec (the only container with poppler-utils) against a temporary copy of
// the uploaded PDF, since uploads live in the app-only session data dir, not the exec-shared
// workspace. The copy is removed once extraction finishes — leaving it behind would make an
// upload agent-exec-reachable just because someone attached a PDF.
import { randomUUID } from "node:crypto";
import { exportToWorkspace } from "../sessionData/store.ts";
import { runInExec } from "../execRpc/client.ts";
import { WORKSPACE_PATH } from "../tools/workspace.ts";

const TMP_DIR = ".attachment-pdf-tmp";

export async function extractPdfText(sessionId: string, relPath: string): Promise<string> {
  const tmpName = `${TMP_DIR}/${randomUUID().slice(0, 12)}.pdf`;
  await exportToWorkspace(sessionId, relPath, WORKSPACE_PATH, tmpName);
  try {
    let stdout = "";
    let stderr = "";
    let exitCode = 0;
    for await (const chunk of runInExec(sessionId, ["pdftotext", `/workspace/${tmpName}`, "-"])) {
      if ("exitCode" in chunk) {
        exitCode = chunk.exitCode;
      } else if (chunk.stream === "stdout") {
        stdout += chunk.chunk;
      } else {
        stderr += chunk.chunk;
      }
    }
    if (exitCode !== 0) {
      throw new Error(stderr.slice(0, 200) || "pdftotext failed");
    }
    return stdout;
  } finally {
    await runShellCleanup(sessionId, tmpName);
  }
}

async function runShellCleanup(sessionId: string, tmpRelPath: string): Promise<void> {
  for await (const _ of runInExec(sessionId, ["rm", "-f", `/workspace/${tmpRelPath}`])) {
    // drain to completion; failure to clean up a temp file isn't fatal
  }
}
