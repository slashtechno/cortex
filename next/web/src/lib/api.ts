// The API client. Framework-free, so a UI framework change touches only components.
import type { Activity, AuthState, CompactResult, FileListing, FilePreview, Impact, JobLog, ProjectSummary, SettingsState, Settings, TaskSummary, TrashEntry } from "@cortex/shared";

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
  createProject: (name: string) => call<ProjectSummary>("POST", "/projects", { name }),
  renameProject: (id: string, name: string) => call<ProjectSummary>("PATCH", `/projects/${id}`, { name }),
  deleteProject: (id: string) => call<void>("DELETE", `/projects/${id}`),
  projectImpact: (id: string) => call<Impact>("GET", `/projects/${id}/impact`),
  createTask: (model: string, projectId?: string) => call<{ id: string }>("POST", "/tasks", { model, ...(projectId ? { projectId } : {}) }),
  deleteTask: (id: string) => call<void>("DELETE", `/tasks/${id}`),
  taskImpact: (id: string) => call<Impact>("GET", `/tasks/${id}/impact`),
  moveTask: (id: string, projectId: string) => call<void>("POST", `/tasks/${id}/move`, { projectId }),
  activity: () => call<Activity>("GET", "/activity"),
  jobLog: (id: string, from = -16_384) => call<JobLog>("GET", `/jobs/${id}/log?from=${from}`),
  stopJob: (id: string) => call<{ state: string }>("POST", `/jobs/${id}/stop`),
  files: (path: string) => call<FileListing>("GET", `/files?path=${encodeURIComponent(path)}`),
  preview: (path: string) => call<FilePreview>("GET", `/files/preview?path=${encodeURIComponent(path)}`),
  rawUrl: (path: string, download = false) => `/api/files/raw?path=${encodeURIComponent(path)}${download ? "&download=1" : ""}`,
  trashFile: (path: string) => call<TrashEntry>("DELETE", `/files?path=${encodeURIComponent(path)}`),
  trash: () => call<{ entries: TrashEntry[]; bytes: number }>("GET", "/trash"),
  restore: (id: string) => call<{ path: string }>("POST", "/trash/restore", { id }),
  emptyTrash: (id?: string) => call<{ removed: number }>("POST", "/trash/empty", id ? { id } : {}),
  settings: () => call<SettingsState>("GET", "/settings"),
  saveSettings: (patch: Partial<Settings>) => call<SettingsState>("PATCH", "/settings", patch),
  send: (id: string, text: string, requestId: string) => call<void>("POST", `/tasks/${id}/messages`, { text, requestId }),
  stop: (id: string) => call<void>("POST", `/tasks/${id}/stop`),
  retry: (id: string, seq: number, text: string, requestId: string) => call<void>("POST", `/tasks/${id}/retry`, { seq, text, requestId }),
  compact: (id: string) => call<CompactResult>("POST", `/tasks/${id}/compact`),
  decide: (actionId: string, decision: "approve" | "deny") => call<{ state: string }>("POST", `/actions/${actionId}`, { decision }),
};
