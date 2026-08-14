// Runs pdftotext in exec — the only container with poppler-utils installed
// (Dockerfile.exec) — against a temporary copy of the uploaded PDF. Uploads
// now live in the app-only session data dir (sessionData/store.ts), not the
// exec-shared workspace, so the file has to be copied in for pdftotext to
// see it and removed again once extraction finishes; leaving it behind would
// make an upload agent-exec-reachable just because someone attached a PDF,
// which is exactly the trust boundary the move to session data was for. This
// still runs regardless of session mode (see attachments.ts's module
// docstring) — it's app-driven text extraction, not a tool call the agent
// invoked.
import { randomUUID } from "node:crypto";
import { exportToWorkspace } from "../sessionData/store.ts";
import { runInExec } from "../execRpc/client.ts";

const WORKSPACE_PATH = process.env.CORTEX_WORKSPACE_PATH ?? "data/workspace";
const TMP_DIR = ".attachment-pdf-tmp";

export async function extractPdfText(sessionId: string, relPath: string): Promise<string> {
  const tmpName = `${TMP_DIR}/${randomUUID().slice(0, 12)}.pdf`;
  await exportToWorkspace(sessionId, relPath, WORKSPACE_PATH, tmpName);
  try {
    let stdout = "";
    let stderr = "";
    let exitCode = 0;
    for await (const chunk of runInExec(["pdftotext", `/workspace/${tmpName}`, "-"])) {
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
    await runShellCleanup(tmpName);
  }
}

async function runShellCleanup(tmpRelPath: string): Promise<void> {
  for await (const _ of runInExec(["rm", "-f", `/workspace/${tmpRelPath}`])) {
    // drain to completion; failure to clean up a temp file isn't fatal
  }
}
