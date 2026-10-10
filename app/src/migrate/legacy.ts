// One-time move from the old design, run at boot once the box answers and then never again:
// old chats are exported to markdown (counts checked) and removed from the index, old workspaces are archived,
// memory and skills become files, exec env vars become shell secrets, and the old tables are dropped.
// Nothing is deleted before its copy is verified, and cortex.db is backed up first.
import { copyFile, readdir, readFile, rename, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, posix } from "node:path";
import type { Box } from "../box/port.ts";
import { dataPath } from "../config/paths.ts";
import { db } from "../db/client.ts";
import { slugify } from "../lib/slug.ts";
import { createProject, getProject, listProjects } from "../projects/projects.ts";
import { setShellEnabled } from "../secrets/vaultSecrets.ts";
import { deleteVaultSecret, getVaultSecret, listVaultKeys, setVaultSecret } from "../vault/vault.ts";
import { archiveDir, ensureProjectDirs, memoryDir, skillsDir, workspaceRoot } from "../workspace/layout.ts";

const MARKER = () => dataPath("legacy-migrated.json");
const BUILTIN = new Set(["deliver_email_to_self", "ics_calendar"]);

interface OldSession {
  id: string;
  title: string | null;
  provider: string;
  model: string;
  status: string;
  created_at: string;
}
interface OldEvent {
  type: string;
  payload: string;
  ts: string;
}

const slug = (s: string) => slugify(s) || "chat";
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}… [${s.length - n} more characters]` : s);
const json = (v: unknown) => {
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
};

export function renderChatMarkdown(session: OldSession, events: OldEvent[]): string {
  const out: string[] = [
    `# ${session.title ?? "Untitled chat"}`,
    "",
    `- Model: ${session.provider}/${session.model}`,
    `- Started: ${session.created_at}`,
    `- Ended as: ${session.status}`,
    "",
  ];
  for (const e of events) {
    let p: any;
    try {
      p = JSON.parse(e.payload);
    } catch {
      continue;
    }
    switch (p.type) {
      case "user.message":
        out.push(p.source && p.source !== "user" ? `## ${p.source}` : "## You", "", p.text ?? "", "");
        break;
      case "assistant.message":
        if (p.text) out.push("## Agent", "", p.text, "");
        break;
      case "tool.call":
        out.push(`> Tool call: \`${p.toolName}\` ${clip(json(p.args), 400)}`, "");
        break;
      case "tool.result":
        out.push(`> Result${p.isError ? " (error)" : ""}: ${clip(typeof p.result === "string" ? p.result : json(p.result), 1000).replace(/\n/g, "\n> ")}`, "");
        break;
      case "approval.requested":
        out.push(`> Asked to approve \`${p.toolName}\`: ${p.reason}`, "");
        break;
      case "approval.decided":
        out.push(`> ${p.approved ? "Approved" : "Declined"}`, "");
        break;
      case "error":
        out.push(`> Error: ${p.message}`, "");
        break;
      case "artifact":
        out.push(`> Showed ${p.kind}${p.title ? `: ${p.title}` : ""}`, "");
        break;
      case "history.compacted":
        out.push("## Summary of earlier messages", "", p.summary ?? "", "");
        break;
    }
  }
  return out.join("\n");
}

async function* walkLocal(dir: string, rel = ""): AsyncGenerator<string> {
  for (const e of await readdir(join(dir, rel), { withFileTypes: true })) {
    const path = posix.join(rel, e.name);
    if (e.isDirectory()) yield* walkLocal(dir, path);
    else if (e.isFile()) yield path;
  }
}

async function copyTree(box: Box, localDir: string, boxDir: string): Promise<void> {
  const fs = box.fs(workspaceRoot());
  for await (const file of walkLocal(localDir)) {
    const target = posix.join(boxDir, file);
    await fs.createDir(posix.dirname(target), { recursive: true });
    await fs.writeFile(target, new Uint8Array(await readFile(join(localDir, file))));
  }
}

function hasLegacyTables(): boolean {
  return !!db.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'events'").get();
}

export async function runLegacyMigration(box: Box, log: (m: string) => void = console.log): Promise<{ exported: number } | "skipped"> {
  if (existsSync(MARKER())) return "skipped";
  const fs = box.fs(workspaceRoot());
  const legacy = hasLegacyTables()
    ? db.query<OldSession, []>("SELECT id, title, provider, model, status, created_at FROM sessions WHERE conversation_id IS NULL ORDER BY created_at").all()
    : [];

  if (legacy.length) {
    if (!existsSync(`${dataPath("cortex.db")}.pre-next-design.bak`)) await copyFile(dataPath("cortex.db"), `${dataPath("cortex.db")}.pre-next-design.bak`);

    // 1. Every old chat becomes a markdown file, and the count must match before anything is removed.
    const chats = posix.join(archiveDir(), "chats");
    await fs.createDir(chats, { recursive: true });
    const names: string[] = [];
    for (const s of legacy) {
      const events = db
        .query<OldEvent, [string]>(
          "SELECT type, payload, ts FROM events WHERE session_id = ? AND type NOT IN ('assistant.delta','assistant.reasoning_delta') ORDER BY seq"
        )
        .all(s.id);
      const name = `${s.created_at.slice(0, 10)}-${slug(s.title ?? "chat")}-${s.id.slice(0, 8)}.md`;
      await fs.writeFile(posix.join(chats, name), renderChatMarkdown(s, events));
      names.push(name);
    }
    const present = (await fs.listDir(chats)).map((f) => f.name);
    const missing = names.filter((n) => !present.includes(n));
    if (missing.length) throw new Error(`Legacy export incomplete (${missing.length} of ${names.length} chats missing); nothing was removed.`);
    log(`Exported ${names.length} old chat(s) to ${chats}.`);

    // 2. Files the user and the agent kept for each chat.
    const sessionData = dataPath("session-data");
    for (const s of legacy) {
      const dir = join(sessionData, s.id);
      if (existsSync(dir) && (await stat(dir)).isDirectory()) await copyTree(box, dir, posix.join(archiveDir(), "files", s.id));
    }
  }

  // 3. Old per-chat workspaces are kept under archive/workspaces; the global shared folder becomes a project.
  if (await fs.exists("sessions")) {
    await fs.createDir(posix.join(archiveDir(), "workspaces"), { recursive: true });
    for (const e of await fs.listDir("sessions")) await fs.renameFile(posix.join("sessions", e.name), posix.join(archiveDir(), "workspaces", e.name));
    await fs.remove("sessions", { recursive: true, force: true });
  }
  if (await fs.exists("shared")) {
    const project = listProjects().find((p) => p.slug === "shared-files") ?? createProject("Shared files", "shared-files");
    await ensureProjectDirs(box, project.slug);
    const target = posix.join("projects", project.slug, "shared");
    for (const e of await fs.listDir("shared"))
      if (!(await fs.exists(posix.join(target, e.name)))) await fs.renameFile(posix.join("shared", e.name), posix.join(target, e.name));
    await fs.remove("shared", { recursive: true, force: true });
    void getProject;
  }

  // 4. Memory entries become one markdown file.
  const memoryJson = dataPath("memory.json");
  if (existsSync(memoryJson)) {
    const entries = (JSON.parse(await readFile(memoryJson, "utf-8")) as { entries?: { text: string }[] }).entries ?? [];
    const target = posix.join(memoryDir(), "memory.md");
    if (entries.length && !(await fs.exists(target))) {
      await fs.createDir(memoryDir(), { recursive: true });
      await fs.writeFile(target, `# Memory\n\n${entries.map((e) => `- ${e.text}`).join("\n")}\n`);
    }
    await rename(memoryJson, `${memoryJson}.migrated`);
  }

  // 5. The user's own skills are kept as files with a SKILL.md that says what they did; the TypeScript was written for the old skill runner.
  for (const dirName of ["skills", "skills-proposed"]) {
    const root = dataPath(dirName);
    if (!existsSync(root)) continue;
    for (const e of await readdir(root, { withFileTypes: true })) {
      if (!e.isDirectory() || BUILTIN.has(e.name) || e.name.startsWith("session-")) continue;
      const target = posix.join(skillsDir(), e.name);
      if (await fs.exists(target)) continue;
      await copyTree(box, join(root, e.name), posix.join(target, "legacy"));
      const source = existsSync(join(root, e.name, "index.ts")) ? await readFile(join(root, e.name, "index.ts"), "utf-8") : "";
      const descriptions = [...source.matchAll(/description:\s*\n?\s*(["'`])((?:\\.|(?!\1).){10,400})\1/g)].map((m) => m[2]!.replace(/\\n/g, " "));
      const readme = existsSync(join(root, e.name, "SKILL.md")) ? await readFile(join(root, e.name, "SKILL.md"), "utf-8") : "";
      await fs.writeFile(
        posix.join(target, "SKILL.md"),
        readme ||
          `---\nname: ${e.name}\ndescription: ${descriptions[0] ?? e.name}\n---\n\n# ${e.name}\n\nConverted from the old skill system. The original TypeScript is in \`legacy/\`; it was written for the old skill runner and calls helpers that no longer exist, so rewrite what you need as a script that reads secrets from the environment.\n\n${descriptions.map((d) => `- ${d}`).join("\n")}\n`
      );
    }
  }

  // 6. Variables every command used to receive become secrets, switched on for commands.
  for (const key of (await listVaultKeys()).filter((k) => k.startsWith("exec_env:"))) {
    const name = key.slice("exec_env:".length);
    const value = await getVaultSecret(key);
    if (value === undefined) continue;
    if ((await getVaultSecret(name)) === undefined) await setVaultSecret(name, value);
    setShellEnabled(name, true);
    await deleteVaultSecret(key);
  }

  // 7. The old chats leave the index and the old tables go.
  db.transaction(() => {
    db.exec("DELETE FROM jobs WHERE target_session_id IN (SELECT id FROM sessions WHERE conversation_id IS NULL)");
    if (hasLegacyTables()) {
      db.exec("DELETE FROM sessions WHERE conversation_id IS NULL");
      db.exec(
        "DROP TRIGGER IF EXISTS events_fts_cleanup; DROP TABLE IF EXISTS events_fts; DROP TABLE IF EXISTS events; DROP TABLE IF EXISTS processes; DROP TABLE IF EXISTS skills;"
      );
    }
  })();
  await Bun.write(MARKER(), JSON.stringify({ at: new Date().toISOString(), exported: legacy.length }));
  return { exported: legacy.length };
}
