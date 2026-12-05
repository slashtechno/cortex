// The API client. Framework-free, so a UI framework change touches only components.
import type { ProjectSummary, TaskSummary } from "@cortex/shared";

export class ApiError extends Error {}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  } catch {
    throw new ApiError("Cortex is unreachable. Check the connection and try again.");
  }
  if (!res.ok) throw new ApiError(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? `Request failed (${res.status})`);
  return (res.status === 204 || res.status === 202 ? undefined : await res.json()) as T;
}

export const api = {
  models: () => call<{ id: string }[]>("GET", "/models"),
  projects: () => call<ProjectSummary[]>("GET", "/projects"),
  tasks: () => call<TaskSummary[]>("GET", "/tasks"),
  createTask: (model: string) => call<{ id: string }>("POST", "/tasks", { model }),
  deleteTask: (id: string) => call<void>("DELETE", `/tasks/${id}`),
  send: (id: string, text: string, requestId: string) => call<void>("POST", `/tasks/${id}/messages`, { text, requestId }),
  stop: (id: string) => call<void>("POST", `/tasks/${id}/stop`),
};
