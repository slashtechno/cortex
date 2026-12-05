// The API client. Framework-free, so a UI framework change touches only components.
import type { AuthState, CompactResult, ProjectSummary, TaskSummary } from "@cortex/shared";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status = 0,
  ) {
    super(message);
  }
}

const unauthorized = new Set<() => void>();
/** Called when any request answers 401, so the app can show the login page. */
export const onUnauthorized = (fn: () => void) => (unauthorized.add(fn), () => void unauthorized.delete(fn));

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  } catch {
    throw new ApiError("Cortex is unreachable. Check the connection and try again.");
  }
  if (res.status === 401 && path !== "/auth/login") unauthorized.forEach((fn) => fn());
  if (!res.ok) throw new ApiError(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? `Request failed (${res.status})`, res.status);
  return (res.status === 204 || (res.status === 202 && !res.headers.get("content-type")?.includes("json")) ? undefined : await res.json()) as T;
}

export const api = {
  auth: () => call<AuthState>("GET", "/auth"),
  login: (password: string) => call<void>("POST", "/auth/login", { password }),
  logout: () => call<void>("POST", "/auth/logout"),
  models: () => call<{ id: string }[]>("GET", "/models"),
  projects: () => call<ProjectSummary[]>("GET", "/projects"),
  tasks: () => call<TaskSummary[]>("GET", "/tasks"),
  createTask: (model: string) => call<{ id: string }>("POST", "/tasks", { model }),
  deleteTask: (id: string) => call<void>("DELETE", `/tasks/${id}`),
  send: (id: string, text: string, requestId: string) => call<void>("POST", `/tasks/${id}/messages`, { text, requestId }),
  stop: (id: string) => call<void>("POST", `/tasks/${id}/stop`),
  retry: (id: string, seq: number, text: string, requestId: string) => call<void>("POST", `/tasks/${id}/retry`, { seq, text, requestId }),
  compact: (id: string) => call<CompactResult>("POST", `/tasks/${id}/compact`),
  decide: (actionId: string, decision: "approve" | "deny") => call<{ state: string }>("POST", `/actions/${actionId}`, { decision }),
};
