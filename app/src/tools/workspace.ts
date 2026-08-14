// Built-in workspace tools — the agent's first real capability. Read/list
// stay local to `app` (already confined by _resolve() below, no reason to
// hop through exec for them); write/delete/exec are the ones with a
// real-world effect and share the "workspace_exec" capability bucket per
// the rewrite plan's naming (tools name their capability after themselves).
// See claude-plans/wise-napping-island.md and the old
// src/cortex/tools/builtin/workspace.py this is ported from.
//
// THREE distinct file surfaces exist and this is only one of them — see
// tools/sessionFiles.ts's module docstring for the full picture:
//   - workspace_* (here): data/workspace, mounted into `exec`. Scratch space
//     for code the agent runs — invisible to the user, no UI, not what
//     "save this for the user" means. Also GLOBAL, not per-session: every
//     session and the exec container share this ONE directory, so a file
//     workspace_write puts here is readable by every other session's
//     workspace_read too. That's the opposite of session_files_*, which is
//     private to the session that created it.
//   - session_files_* (sessionFiles.ts): data/session-data/<sessionId>/,
//     app-only. Persistent, user-visible files (uploads + anything the
//     agent explicitly saves) shown in the session's files panel.
//   - render_artifact (artifacts.ts): no file at all — a one-off inline
//     preview in the chat itself.
import { z } from "zod";
import { mkdir, readFile, writeFile, readdir, stat, rm, type Dirent } from "node:fs/promises";
import { resolve, relative, join } from "node:path";
import type { ToolDef } from "../run/loop.ts";
import { runInExec } from "../execRpc/client.ts";

// Exported so every other reader of this directory (sessionFiles.ts's
// export/import bridge, attachments/pdf.ts) shares one root instead of each
// redeclaring the same env-var-with-default.
export const WORKSPACE_PATH = process.env.CORTEX_WORKSPACE_PATH ?? "data/workspace";

// Resolves a path within the workspace, rejecting any escape attempt (e.g.
// "../../etc/passwd") the same way skills/safeName.ts guards skill names —
// untrusted, model-chosen input joined onto a base directory. Exported so
// other workspace-reading tools (e.g. artifacts.ts's render_image) share
// the same guard instead of re-resolving the path themselves.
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
        if (controller.signal.aborted) return { stdout: "", stderr: "Command timed out", exitCode: -1 };
        throw err;
      } finally {
        clearTimeout(timer);
      }
    },
  },
];

// Exported for tests / callers that want the plain shell-exec behavior
// without going through the ToolDef wrapper above.
export { runShellInExec };
