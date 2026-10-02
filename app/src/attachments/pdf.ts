// Runs pdftotext in exec (the only container with poppler-utils) on a temporary workspace copy of
// the upload, removed afterwards so the upload does not stay reachable by the agent's shell.
import { randomUUID } from "node:crypto";
import { exportToWorkspace } from "../sessionData/store.ts";
import { runInExec } from "../execRpc/client.ts";
import { WORKSPACE_PATH } from "../sessionData/workspacePaths.ts";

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
    // Drained to completion; a failed cleanup of a temp file is not fatal.
  }
}
