// Runs pdftotext in exec against the shared workspace path. This is a
// fixed-shape command app itself constructs from an already-sanitized
// upload path, not agent-chosen text — same trust category as the upload
// itself, not a tool call the agent invoked, so it runs regardless of
// session mode (see attachments.ts's module docstring).
import { runInExec } from "../execRpc/client.ts";

export async function extractPdfText(relPath: string): Promise<string> {
  const workspacePath = `/workspace/${relPath}`;
  let stdout = "";
  let stderr = "";
  let exitCode = 0;
  for await (const chunk of runInExec(["pdftotext", workspacePath, "-"])) {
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
}
