// Built-in workspace tools. Read/list stay local to `app` (confined by resolveInWorkspace
// below); write/delete/exec have a real-world effect and share the "workspace_exec" bucket.
//
// This is one of three file surfaces (see tools/sessionFiles.ts for the full picture):
// workspace_* (here) is data/workspace, mounted into `exec` — GLOBAL scratch space shared by
// every session, not private like session_files_*, and invisible to the user. session_files_*
// is per-session and user-visible. render_artifact is no file at all.
import { z } from "zod";
import { mkdir, readFile, writeFile, readdir, stat, rm } from "node:fs/promises";
import type { Dirent } from "node:fs";
import { resolve, relative, join } from "node:path";
import type { ToolDef } from "../run/loop.ts";
import { runInExec } from "../execRpc/client.ts";
import { currentAbortSignal } from "../run/context.ts";

// Exported so other readers of this directory (sessionFiles.ts, attachments/pdf.ts) share
// one root instead of each redeclaring the same env-var-with-default.
export const WORKSPACE_PATH = process.env.CORTEX_WORKSPACE_PATH ?? "data/workspace";

// Rejects any escape attempt (e.g. "../../etc/passwd") since path is untrusted, model-chosen
// input. Exported so other tools (e.g. render_image) share this guard instead of reimplementing it.
export function resolveInWorkspace(path: string): string {
  const base = resolve(WORKSPACE_PATH);
  const full = resolve(base, path.replace(/^\/+/, ""));
  if (full !== base && !full.startsWith(base + "/")) {
    throw new Error(`Path "${path}" escapes the workspace`);
  }
  return full;
}

async function runShellInExec(command: string): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  let stdout = "";
  let stderr = "";
  let exitCode = 0;
  for await (const chunk of runInExec(["/bin/sh", "-c", command], { cwd: "/workspace" })) {
    if ("exitCode" in chunk) exitCode = chunk.exitCode;
    else if (chunk.stream === "stdout") stdout += chunk.chunk;
    else stderr += chunk.chunk;
  }
  return { stdout, stderr, exitCode };
}

const readSchema = z.object({ path: z.string() });
const listSchema = z.object({ path: z.string().default("") });
const writeSchema = z.object({ path: z.string(), content: z.string() });
const deleteSchema = z.object({ path: z.string() });
const execSchema = z.object({ command: z.string(), timeout: z.number().optional() });

export const workspaceTools: ToolDef[] = [
  {
    name: "workspace_read",
    description:
      "Read a text file from the code execution sandbox (scratch space for workspace_exec — not visible to " +
      "the user; use session_files_read for persistent files). Args: path (string, relative to the workspace root).",
    inputSchema: readSchema,
    capability: null,
    execute: async (args: unknown) => {
      const { path } = readSchema.parse(args);
      const full = resolveInWorkspace(path);
      return { path, content: await readFile(full, "utf-8") };
    },
  },
  {
    name: "workspace_list",
    description:
      "List files and directories in the code execution sandbox (use session_files_list for user-visible " +
      "session files instead). Args: path (string, relative to the workspace root; \"\" for the root).",
    inputSchema: listSchema,
    capability: null,
    execute: async (args: unknown) => {
      const { path } = listSchema.parse(args);
      const full = resolveInWorkspace(path);
      await mkdir(full, { recursive: true });
      const entries = await readdir(full, { withFileTypes: true });
      const items = await Promise.all(
        entries.map(async (e: Dirent) => ({
          name: e.name,
          type: e.isDirectory() ? "dir" : "file",
          size: e.isFile() ? (await stat(join(full, e.name))).size : 0,
        }))
      );
      return { path, items };
    },
  },
  {
    name: "workspace_write",
    description:
      "Write (creating or overwriting) a text file in the code execution sandbox — scratch space for " +
      "workspace_exec, not how you save something for the user (use session_files_write for that). Shared by " +
      "every session, not private to this one — don't put anything here you wouldn't want another " +
      "conversation to read or overwrite. Args: path (string), content (string).",
    inputSchema: writeSchema,
    capability: "workspace_exec",
    execute: async (args: unknown) => {
      const { path, content } = writeSchema.parse(args);
      const full = resolveInWorkspace(path);
      await mkdir(resolve(full, ".."), { recursive: true });
      await writeFile(full, content, "utf-8");
      return { status: "ok", path };
    },
  },
  {
    name: "workspace_delete",
    description:
      "Delete a file or directory (recursively) in the code execution sandbox (use session_files_delete for " +
      "session files instead). Shared by every session, so this can delete another session's files too — only " +
      "delete paths you created or were told to remove. Args: path (string).",
    inputSchema: deleteSchema,
    capability: "workspace_exec",
    execute: async (args: unknown) => {
      const { path } = deleteSchema.parse(args);
      const full = resolveInWorkspace(path);
      await rm(full, { recursive: true, force: true });
      return { status: "deleted", path };
    },
  },
  {
    name: "workspace_exec",
    description:
      "Run a shell command in an isolated container. cwd is the same directory workspace_read/write/list " +
      "see (NOT session files) — write output there directly, not to /tmp, or workspace_read won't find it. " +
      "node is available; python3 and common CLI tools (e.g. xxd) are not — check with `which` first. Has " +
      "network access, no secrets. To operate on an uploaded/session file, session_files_export it in here " +
      "first. Args: command (string), timeout (number, seconds, optional, default 60).",
    inputSchema: execSchema,
    capability: "workspace_exec",
    execute: async (args: unknown) => {
      const { command, timeout } = execSchema.parse(args);
      const ms = (timeout ?? 60) * 1000;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), ms);
      // Also cancel on Stop, not just this call's own timeout — otherwise a
      // long-running command keeps the run un-stoppable until it times out.
      const runSignal = currentAbortSignal();
      const onRunAbort = () => controller.abort();
      runSignal?.addEventListener("abort", onRunAbort);
      try {
        let stdout = "";
        let stderr = "";
        let exitCode = 0;
        for await (const chunk of runInExec(["/bin/sh", "-c", command], {
          cwd: "/workspace",
          signal: controller.signal,
        })) {
          if ("exitCode" in chunk) exitCode = chunk.exitCode;
          else if (chunk.stream === "stdout") stdout += chunk.chunk;
          else stderr += chunk.chunk;
        }
        return { stdout, stderr, exitCode };
      } catch (err) {
        if (runSignal?.aborted) throw err;
        if (controller.signal.aborted) return { stdout: "", stderr: "Command timed out", exitCode: -1 };
        throw err;
      } finally {
        clearTimeout(timer);
        runSignal?.removeEventListener("abort", onRunAbort);
      }
    },
  },
];

export { runShellInExec };
