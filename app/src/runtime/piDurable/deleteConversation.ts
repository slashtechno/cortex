import type { SqliteDatabase } from "@earendil-works/pi-durable/storage/sqlite";
import { ConversationBusy } from "../port.ts";

// The run-store layout this knows. Any other version refuses to delete rather than leave rows behind.
const KNOWN_SCHEMA_VERSION = 1;

// Pi Durable has no delete, so this removes a conversation's rows from its tables in one transaction. The
// run-store test counts every table, so a new one that points at a conversation fails there.
export async function deleteConversation(db: SqliteDatabase, id: number): Promise<void> {
  await db.transaction(async (tx) => {
    const version = (await tx.get<{ version: number }>("SELECT version FROM durable_schema"))?.version;
    if (version !== KNOWN_SCHEMA_VERSION) throw new Error(`Cannot delete from a run store with schema version ${version}`);
    // Cortex starts no child conversations. If one exists, refuse rather than orphan it.
    const owned = await tx.get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM conversations WHERE owner_conversation_id = ? OR owner_task_id IN (SELECT id FROM tasks WHERE conversation_id = ?)",
      id,
      id
    );
    if (owned?.n) throw new Error(`Conversation ${id} owns other conversations, which cannot be deleted yet`);
    const unfinished = await tx.get<{ n: number }>("SELECT COUNT(*) AS n FROM tasks WHERE conversation_id = ? AND status != 'terminal'", id);
    if (unfinished?.n) throw new ConversationBusy();
    const docs = "(scope_kind = 'conversation' AND owner_id = ?) OR (scope_kind = 'task' AND owner_id IN (SELECT id FROM tasks WHERE conversation_id = ?))";
    for (const table of ["entries", "tasks", "submissions"]) {
      await tx.run(`DELETE FROM record_ids WHERE id IN (SELECT id FROM ${table} WHERE conversation_id = ?)`, id);
    }
    await tx.run(`DELETE FROM record_ids WHERE id IN (SELECT id FROM documents WHERE ${docs})`, id, id);
    await tx.run(`DELETE FROM document_revisions WHERE document_id IN (SELECT id FROM documents WHERE ${docs})`, id, id);
    await tx.run(`DELETE FROM documents WHERE ${docs}`, id, id);
    for (const table of ["entries", "submissions", "tasks"]) await tx.run(`DELETE FROM ${table} WHERE conversation_id = ?`, id);
    await tx.run("DELETE FROM conversations WHERE id = ?", id);
    await tx.run("DELETE FROM record_ids WHERE id = ?", id);
  });
}
