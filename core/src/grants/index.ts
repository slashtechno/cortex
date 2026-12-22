// What a connection may reach on the user's behalf: scopes they allowed, always or in one task. It knows nothing of what a scope names.
import type { Grant, GrantLength } from "@cortex/shared";
import type { Store, Task } from "../store/index.ts";

export type Grants = ReturnType<typeof createGrants>;

export function createGrants(o: { store: Store }) {
  const { store } = o;
  /** A child works for its parent, so it shares the parent's. */
  const ownerOf = (task: Pick<Task, "id" | "parentId">) => task.parentId ?? task.id;
  const forTask = (connectionId: string, task: Pick<Task, "id" | "parentId">) => store.grants(connectionId).filter((g) => g.taskId === null || g.taskId === ownerOf(task));

  return {
    list: (connectionId: string): Grant[] =>
      store.grants(connectionId).map((g) => ({ id: g.id, scope: g.scope, task: g.taskId ? { id: g.taskId, title: g.taskTitle ?? "" } : null, createdAt: g.createdAt, usedAt: g.usedAt })),
    scopes: (connectionId: string, task: Pick<Task, "id" | "parentId">): string[] => [...new Set(forTask(connectionId, task).map((g) => g.scope))],
    allows: (connectionId: string, task: Pick<Task, "id" | "parentId">, scope: string): boolean => forTask(connectionId, task).some((g) => g.scope === scope),
    use(connectionId: string, task: Pick<Task, "id" | "parentId">, scope: string) {
      for (const g of forTask(connectionId, task)) if (g.scope === scope) store.useGrant(g.id);
    },
    give(connectionId: string, scope: string, length: GrantLength, task: Pick<Task, "id" | "parentId"> | null) {
      store.createGrant({ connectionId, scope, taskId: length === "task" && task ? ownerOf(task) : null });
    },
    remove: (connectionId: string, id: string): boolean => store.grant(id)?.connectionId === connectionId && store.deleteGrant(id),
  };
}
