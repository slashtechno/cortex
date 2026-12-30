// The API client. Framework-free, so a UI framework change touches only components.
import type {
  BuiltinSkill,
  JobSummary,
  AuthState,
  CompactResult,
  ConnectionEdit,
  ConnectionInput,
  ConnectionSummary,
  MailboxInfo,
  FileListing,
  FilePreview,
  Impact,
  JobLog,
  Mode,
  ModelChoices,
  ModelRef,
  OnExists,
  ProjectSummary,
  ProviderInput,
  ProviderModels,
  ProviderSummary,
  WebSearchSettings,
  Rule,
  RuleVerdict,
  SettingsState,
  SkillDetail,
  SkillSuggestion,
  SkillSummary,
  Settings,
  SetupState,
  TaskSummary,
  TrashEntry,
  ItemsPage,
  MemoryState,
  NeedsYou,
  MemoryBulkAction,
  MemoryKind,
  PushState,
  TimeZoneState,
  PushSubscriptionInput,
  TimingPreview,
  Update,
  ScheduleInput,
  Timing,
  ScheduleSummary,
  ScheduleBulkAction,
  AboutState,
  AccessState,
  AppSummary,
  BulkResult,
  Owned,
  BackupSummary,
  PasskeyChallenge,
  PasskeySummary,
  StorageState,
  TailscaleMode,
  TotpSetup,
  VariableSummary,
  TotpState,
  SearchIndex,
  SearchResult,
} from "@cortex/shared";
import { readStored, STORED, writeStored } from "./stored.ts";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status = 0,
    /** The form field the error is about, when the server names one. */
    readonly field?: string,
    /** The rest of the server's error body, such as the state a settled action is in. */
    readonly data: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

/** A query's error, unless it is an outage and older data is still on screen: the Reconnecting pill reports that. */
export const loadError = (q: { error: Error | null; data?: unknown }) => (q.data !== undefined && q.error instanceof ApiError && (!q.error.status || q.error.status >= 502) ? null : q.error);

const unauthorized = new Set<() => void>();
/** Called when any request answers 401, so the app can show the login page. */
export const onUnauthorized = (fn: () => void) => (unauthorized.add(fn), () => void unauthorized.delete(fn));

// A sign-in proxy in front of Cortex answers a request with an expired session by redirecting it to its login page, which a fetch cannot
// follow; reloading the page lets the proxy show it. At most once a minute, so a proxy that redirects every time cannot loop.
const RELOAD_GAP_MS = 60_000;
const PROXY_SIGN_IN = "The sign-in in front of Cortex has ended. Reload the page to sign in again.";

function proxySignedOut(): never {
  if (Date.now() - readStored(STORED.proxyReload) > RELOAD_GAP_MS) {
    writeStored(STORED.proxyReload, Date.now());
    location.reload();
  }
  throw new ApiError(PROXY_SIGN_IN);
}

/** An empty list is left out: the server takes a list of at least one. */
const named = ({ projects, tasks }: Owned): Owned => ({ projects: projects?.length ? projects : undefined, tasks: tasks?.length ? tasks : undefined });

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    // These calls never redirect, so a redirect is the proxy's.
    res = await fetch(`/api${path}`, { method, redirect: "manual", headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  } catch {
    throw new ApiError("Cortex is unreachable. Check the connection and try again.");
  }
  if (res.type === "opaqueredirect") proxySignedOut();
  if (res.status === 401 && path !== "/auth/login" && path !== "/auth/passkey/login") unauthorized.forEach((fn) => void fn());
  if (!res.ok) {
    const b = (await res.json().catch(() => null)) as ({ error?: string; field?: string } & Record<string, unknown>) | null;
    throw new ApiError(b?.error ?? `Request failed (${res.status})`, res.status, b?.field, b ?? {});
  }
  return (res.status === 204 || (res.status === 202 && !res.headers.get("content-type")?.includes("json")) ? undefined : await res.json()) as T;
}

/** Sends a file as the request body, reporting progress; fetch cannot report an upload's progress. */
function upload(path: string, file: Blob, o: { exists?: OnExists; onProgress?: (fraction: number) => void } = {}): Promise<{ path: string; size: number; created: boolean }> {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open("PUT", `/api/files/raw?path=${encodeURIComponent(path)}&exists=${o.exists ?? "refuse"}`);
    x.responseType = "json";
    x.upload.onprogress = (e) => e.lengthComputable && o.onProgress?.(e.loaded / e.total);
    x.onerror = () => reject(new ApiError("Cortex is unreachable. Check the connection and try again."));
    x.onload = () => {
      if (x.status === 401) unauthorized.forEach((fn) => void fn());
      if (x.status >= 200 && x.status < 300) resolve(x.response);
      else reject(new ApiError((x.response as { error?: string } | null)?.error ?? `Upload failed (${x.status})`, x.status));
    };
    x.send(file);
  });
}

export type ExportFormat = "md" | "json";

export const api = {
  auth: () => call<AuthState>("GET", "/auth"),
  login: (password: string, code?: string) => call<void>("POST", "/auth/login", code ? { password, code } : { password }),
  logout: () => call<void>("POST", "/auth/logout"),
  changePassword: (current: string, password: string) => call<void>("POST", "/auth/password", { current, password }),
  setup: () => call<SetupState>("GET", "/setup"),
  providers: () => call<ProviderSummary[]>("GET", "/providers"),
  addProvider: (p: ProviderInput) => call<{ provider: ProviderSummary; models: ProviderModels }>("POST", "/providers", p),
  updateProvider: (id: string, p: ProviderInput) => call<{ provider: ProviderSummary; models: ProviderModels }>("PATCH", `/providers/${id}`, p),
  deleteProvider: (id: string) => call<void>("DELETE", `/providers/${id}`),
  providerModels: (id: string) => call<ProviderModels>("GET", `/providers/${encodeURIComponent(id)}/models`),
  choices: () => call<ModelChoices>("GET", "/models/choices"),
  setChoices: (c: Partial<Record<keyof ModelChoices, ModelRef | null>>) => call<ModelChoices>("PATCH", "/models/choices", c),
  webSearch: () => call<WebSearchSettings>("GET", "/settings/search"),
  setWebSearch: (o: { use?: string; key?: string | null }) => call<WebSearchSettings>("PATCH", "/settings/search", o),
  variables: () => call<VariableSummary[]>("GET", "/variables"),
  putVariable: (name: string, value: string) => call<VariableSummary[]>("PUT", "/variables", { name, value }),
  setVariableProjects: (id: string, projectIds: string[]) => call<VariableSummary[]>("PUT", `/variables/${id}/projects`, { projectIds }),
  deleteVariable: (id: string) => call<void>("DELETE", `/variables/${id}`),
  rules: () => call<Rule[]>("GET", "/rules"),
  addRule: (r: { tool: string; pattern: string | null; verdict: RuleVerdict }) => call<Rule>("POST", "/rules", r),
  deleteRule: (id: string) => call<void>("DELETE", `/rules/${id}`),
  connections: () => call<ConnectionSummary[]>("GET", "/connections"),
  addConnection: (c: ConnectionInput) => call<ConnectionSummary>("POST", "/connections", c),
  /** Signs in to a mail account that is not saved yet and lists its folders. */
  probeMailboxes: (i: { url: string; token: string }) => call<{ mailboxes: MailboxInfo[] }>("POST", "/connections/mailboxes", i),
  connectionMailboxes: (id: string) => call<{ mailboxes: MailboxInfo[] }>("GET", `/connections/${id}/mailboxes`),
  setConnectionMailboxes: (id: string, mailboxes: string[], addresses: string[]) => call<ConnectionSummary>("PUT", `/connections/${id}/mailboxes`, { mailboxes, addresses }),
  editConnection: (id: string, e: ConnectionEdit) => call<ConnectionSummary>("PATCH", `/connections/${id}`, e),
  renameConnection: (id: string, name: string) => call<ConnectionSummary>("PUT", `/connections/${id}/name`, { name }),
  deleteConnection: (id: string) => call<void>("DELETE", `/connections/${id}`),
  refreshConnection: (id: string) => call<ConnectionSummary>("POST", `/connections/${id}/refresh`),
  setConnectionToken: (id: string, token: string) => call<ConnectionSummary>("PUT", `/connections/${id}/token`, { token }),
  signOutConnection: (id: string) => call<ConnectionSummary>("POST", `/connections/${id}/signout`),
  authorizeConnection: (id: string) => call<{ url: string | null }>("POST", `/connections/${id}/authorize`),
  setToolPolicy: (id: string, tool: string, policy: RuleVerdict | null) => call<ConnectionSummary>("PATCH", `/connections/${id}/tools/${encodeURIComponent(tool)}`, { policy }),
  setConnectionProjects: (id: string, projectIds: string[]) => call<ConnectionSummary>("PUT", `/connections/${id}/projects`, { projectIds }),
  /** Only these ids; approvals run oldest first. `count`: how many were still waiting. */
  decideAll: (d: { approve?: string[]; deny?: string[] }) => call<{ count: number }>("POST", "/actions", d),
  projects: () => call<ProjectSummary[]>("GET", "/projects"),
  tasks: () => call<TaskSummary[]>("GET", "/tasks"),
  createProject: (name: string) => call<ProjectSummary>("POST", "/projects", { name }),
  renameProject: (id: string, name: string) => call<ProjectSummary>("PATCH", `/projects/${id}`, { name }),
  setProjectMode: (id: string, mode: Mode) => call<ProjectSummary>("PATCH", `/projects/${id}`, { mode }),
  /** Projects and tasks in one go. */
  delete: (what: Owned, deleteMemories = false) => call<void>("POST", "/delete", { ...named(what), deleteMemories }),
  impact: (what: Owned) => call<Impact>("POST", "/delete/impact", named(what)),
  createTask: ({ model, ...o }: { model?: ModelRef; projectId?: string; browser?: string | null; mode?: Mode }) => call<TaskSummary>("POST", "/tasks", { ...model, ...o }),
  renameTask: (id: string, title: string) => call<TaskSummary>("PATCH", `/tasks/${id}`, { title }),
  setTaskMode: (id: string, mode: Mode) => call<TaskSummary>("PATCH", `/tasks/${id}`, { mode }),
  setTaskBrowser: (id: string, browser: string | null) => call<TaskSummary>("PATCH", `/tasks/${id}`, { browser }),
  setTaskModel: (id: string, model: ModelRef) => call<TaskSummary>("PATCH", `/tasks/${id}`, model),
  moveTasks: (ids: string[], projectId: string) => call<BulkResult>("POST", "/tasks/move", { ids, projectId }),
  moveApps: (ids: string[], projectId: string) => call<BulkResult>("POST", "/apps/move", { ids, projectId }),
  exportUrl: (id: string, format: ExportFormat, include: { reasoning: boolean; tools: boolean }) =>
    `/api/tasks/${id}/export?${new URLSearchParams({ format, ...(format === "md" && include.reasoning ? { reasoning: "1" } : {}), ...(format === "md" && include.tools ? { tools: "1" } : {}) })}`,
  jobs: () => call<JobSummary[]>("GET", "/jobs"),
  jobLog: (id: string, from = -16_384) => call<JobLog>("GET", `/jobs/${id}/log?from=${from}`),
  stopJob: (id: string) => call<{ state: string }>("POST", `/jobs/${id}/stop`),
  files: (path: string) => call<FileListing>("GET", `/files?path=${encodeURIComponent(path)}`),
  preview: (path: string) => call<FilePreview>("GET", `/files/preview?path=${encodeURIComponent(path)}`),
  zipUrl: (path: string) => `/api/files/zip?path=${encodeURIComponent(path)}`,
  rawUrl: (path: string, download = false) => `/api/files/raw?path=${encodeURIComponent(path)}${download ? "&download=1" : ""}`,
  makeFolder: (path: string) => call<{ path: string }>("POST", "/files/folder", { path }),
  moveFile: (from: string, to: string) => call<{ from: string; to: string }>("POST", "/files/move", { from, to }),
  copyFile: (from: string, to: string) => call<{ from: string; to: string }>("POST", "/files/copy", { from, to }),
  upload,
  trashFile: (path: string) => call<TrashEntry>("DELETE", `/files?path=${encodeURIComponent(path)}`),
  trash: () => call<{ entries: TrashEntry[]; bytes: number }>("GET", "/trash"),
  restore: (id: string) => call<{ path: string }>("POST", "/trash/restore", { id }),
  emptyTrash: (id?: string) => call<{ removed: number }>("POST", "/trash/empty", id ? { id } : {}),
  settings: () => call<SettingsState>("GET", "/settings"),
  saveSettings: (patch: Partial<Settings>) => call<SettingsState>("PATCH", "/settings", patch),
  send: (id: string, text: string, requestId: string, attachments: string[] = []) => call<void>("POST", `/tasks/${id}/messages`, { text, requestId, ...(attachments.length ? { attachments } : {}) }),
  stop: (id: string) => call<void>("POST", `/tasks/${id}/stop`),
  resume: (id: string) => call<void>("POST", `/tasks/${id}/resume`),
  retry: (id: string, seq: number, text: string, requestId: string) => call<void>("POST", `/tasks/${id}/retry`, { seq, text, requestId }),
  compact: (id: string) => call<CompactResult>("POST", `/tasks/${id}/compact`),
  needs: () => call<NeedsYou>("GET", "/needs"),
  updates: () => call<Update[]>("GET", "/updates"),
  /** The user saw these tasks up to `seq`: what they had to read there leaves Home, and their notifications close. */
  seen: (tasks: { id: string; seq: number }[]) => call<void>("POST", "/tasks/seen", { tasks }),
  unread: (id: string) => call<void>("POST", `/tasks/${id}/unread`),
  itemsBefore: (taskId: string, before: number) => call<ItemsPage>("GET", `/tasks/${taskId}/items?before=${before}`),
  latestItems: (taskId: string) => call<ItemsPage>("GET", `/tasks/${taskId}/items`),
  schedules: () => call<ScheduleSummary[]>("GET", "/schedules"),
  createSchedule: (w: ScheduleInput & { originTaskId?: string }) => call<ScheduleSummary>("POST", "/schedules", w),
  updateSchedule: (id: string, w: Partial<ScheduleInput> & { enabled?: boolean }) => call<ScheduleSummary>("PATCH", `/schedules/${id}`, w),
  deleteSchedule: (id: string) => call<void>("DELETE", `/schedules/${id}`),
  bulkSchedules: (action: ScheduleBulkAction, ids: string[]) => call<{ count: number }>("POST", "/schedules/bulk", { action, ids }),
  runSchedule: (id: string) => call<ScheduleSummary>("POST", `/schedules/${id}/run`),
  previewTiming: (timing: Timing) => call<TimingPreview>("POST", "/schedules/preview", { timing }),
  searchIndex: () => call<SearchIndex>("GET", "/search/index"),
  search: (q: string, projectId?: string | null) => call<SearchResult>("GET", `/search?${new URLSearchParams({ q, ...(projectId ? { project: projectId } : {}) })}`),
  memories: (projectId: string) => call<MemoryState>("GET", `/memories?project=${encodeURIComponent(projectId)}`),
  addMemory: (n: { projectId: string; kind: MemoryKind; text: string }) => call<MemoryState>("POST", "/memories", n),
  editMemory: (id: string, n: { projectId: string; kind: MemoryKind; text: string }) => call<MemoryState>("PATCH", `/memories/${id}`, n),
  bulkMemories: (action: MemoryBulkAction, ids: string[]) => call<{ count: number }>("POST", "/memories/bulk", { action, ids }),
  moveMemories: (ids: string[], projectId: string) => call<BulkResult>("POST", "/memories/move", { ids, projectId }),
  deleteMemory: (id: string) => call<MemoryState>("DELETE", `/memories/${id}`),
  skills: () => call<SkillSummary[]>("GET", "/skills"),
  skill: (name: string) => call<SkillDetail>("GET", `/skills/${encodeURIComponent(name)}`),
  createSkill: (text: string) => call<SkillDetail>("POST", "/skills", { text }),
  updateSkill: (name: string, text: string) => call<SkillDetail>("PUT", `/skills/${encodeURIComponent(name)}`, { text }),
  deleteSkill: (name: string) => call<void>("DELETE", `/skills/${encodeURIComponent(name)}`),
  builtinSkills: () => call<BuiltinSkill[]>("GET", "/builtin-skills"),
  setBuiltinSkill: (name: string, enabled: boolean) => call<BuiltinSkill[]>("PUT", `/builtin-skills/${encodeURIComponent(name)}`, { enabled }),
  skillSuggestions: () => call<SkillSuggestion[]>("GET", "/skill-suggestions"),
  keepSkill: (s: Pick<SkillSuggestion, "name" | "text" | "files">) => call<void>("POST", `/skill-suggestions/${encodeURIComponent(s.name)}/keep`, { text: s.text, files: s.files }),
  discardSkill: (name: string) => call<void>("DELETE", `/skill-suggestions/${encodeURIComponent(name)}`),
  push: () => call<PushState>("GET", "/push"),
  subscribePush: (s: PushSubscriptionInput) => call<PushState>("PUT", "/push", s),
  unsubscribePush: () => call<PushState>("DELETE", "/push"),
  testPush: () => call<void>("POST", "/push/test"),
  timeZone: () => call<TimeZoneState>("GET", "/settings/timezone"),
  setTimeZone: (timeZone: string) => call<TimeZoneState>("PUT", "/settings/timezone", { timeZone }),
  setProjectModel: (id: string, model: ModelRef | null) => call<ProjectSummary>("PATCH", `/projects/${id}`, { model }),
  apps: () => call<AppSummary[]>("GET", "/apps"),
  startApp: (id: string) => call<AppSummary[]>("POST", `/apps/${id}/start`),
  stopApp: (id: string) => call<AppSummary[]>("POST", `/apps/${id}/stop`),
  bulkApps: (action: "stop" | "start" | "delete", ids: string[]) => call<BulkResult>("POST", "/apps/bulk", { action, ids }),
  deleteApp: (id: string) => call<void>("DELETE", `/apps/${id}`),
  access: () => call<AccessState>("GET", "/access"),
  setTailscale: (mode: TailscaleMode) => call<AccessState>("PUT", "/access/tailscale", { mode }),
  totp: () => call<TotpState>("GET", "/auth/totp"),
  beginTotp: (password: string) => call<TotpSetup>("POST", "/auth/totp/setup", { password }),
  enableTotp: (code: string) => call<{ codes: string[] }>("POST", "/auth/totp/enable", { code }),
  disableTotp: (password: string, code: string) => call<void>("POST", "/auth/totp/disable", { password, code }),
  renewTotpCodes: (password: string, code: string) => call<{ codes: string[] }>("POST", "/auth/totp/codes", { password, code }),
  passkeys: () => call<PasskeySummary[]>("GET", "/auth/passkeys"),
  passkeyOptions: (password: string, code?: string) => call<PasskeyChallenge>("POST", "/auth/passkeys/options", code ? { password, code } : { password }),
  addPasskey: (id: string, response: unknown) => call<PasskeySummary>("POST", "/auth/passkeys", { id, response }),
  renamePasskey: (id: string, name: string) => call<void>("PATCH", `/auth/passkeys/${id}`, { name }),
  removePasskey: (id: string, password: string) => call<void>("DELETE", `/auth/passkeys/${id}`, { password }),
  passkeyLoginOptions: () => call<PasskeyChallenge>("POST", "/auth/passkey/options"),
  passkeyLogin: (id: string, response: unknown) => call<void>("POST", "/auth/passkey/login", { id, response }),
  storage: () => call<StorageState>("GET", "/storage"),
  backUp: () => call<BackupSummary>("POST", "/backups"),
  backupUrl: (name: string) => `/api/backups/${encodeURIComponent(name)}`,
  deleteBackup: (name: string) => call<void>("DELETE", `/backups/${encodeURIComponent(name)}`),
  about: () => call<AboutState>("GET", "/about"),
  decide: (actionId: string, decision: "approve" | "deny") => call<{ state: string }>("POST", `/actions/${actionId}`, { decision }),
};
