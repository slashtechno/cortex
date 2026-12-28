// What the routes are given. Routes only translate; behavior lives in tasks, runner, auth and store.
import type { Delta } from "@cortex/shared";
import type { Store } from "../store/index.ts";
import type { BrowserLive } from "../browser/live.ts";
import type { Tasks } from "../tasks/index.ts";
import type { Runner } from "../runner/index.ts";
import type { Box } from "../ports/box.ts";
import type { SkillFiles } from "../ports/skills.ts";
import type { BuiltinSkills } from "../skills/builtin.ts";
import type { SkillSuggestions } from "../skills/index.ts";
import type { Jobs } from "../jobs/index.ts";
import type { Lifecycle } from "../lifecycle/index.ts";
import type { Projects } from "../projects/index.ts";
import type { SettingsApi } from "../settings/index.ts";
import type { WebSearch } from "../models/webSearch.ts";
import type { Models } from "../models/index.ts";
import type { Connections } from "../connections/index.ts";
import type { Link } from "../link/index.ts";
import type { Variables, Vault } from "../vault/index.ts";
import type { Memories } from "../memories/index.ts";
import type { Search } from "../search/index.ts";
import type { Schedules } from "../schedules/index.ts";
import type { Push } from "../push/index.ts";
import type { Apps } from "../apps/index.ts";
import type { AppGate } from "../apps/gate.ts";
import type { Access } from "../access/index.ts";
import type { Passkeys, Totp } from "../auth/index.ts";
import type { Backups } from "../lifecycle/backup.ts";
import type { AboutState, StorageState } from "@cortex/shared";

export type ApiDeps = {
  /** The live browser view each task page can open. */
  live: Pick<BrowserLive, "connect">;
  hosts: Set<string>;
  store: Store;
  tasks: Tasks;
  runner: Runner;
  models: Models;
  webSearch: WebSearch;
  connections: Connections;
  link: Link;
  variables: Variables;
  vault: Vault;
  box: Box;
  skills: SkillFiles;
  skillSuggestions: SkillSuggestions;
  builtinSkills: BuiltinSkills;
  jobs: Jobs;
  lifecycle: Lifecycle;
  projects: Projects;
  settings: SettingsApi;
  memories: Memories;
  search: Search;
  schedules: Schedules;
  push: Push;
  apps: Apps;
  access: Access;
  totp: Totp;
  passkeys: Passkeys;
  backups: Backups;
  storage: () => Promise<StorageState>;
  about: () => Promise<AboutState>;
  /** A project's default model, else the default; for new tasks. */
  modelFor: (projectId: string) => { providerId: string | null; model: string };
  deltas: Map<string, Delta>;
  onDelta: Set<(taskId: string, d: Delta | null) => void>;
  /** CORTEX_URL's addresses: requests naming one were sent over its protocol. */
  sites?: URL[];
  /** Hands a signed-in browser's sign-in to an app's own name. */
  gate: AppGate;
  /** CORTEX_PROXY_USER: the user the trusted proxy names when Cortex's owner signed in there; null to use only Cortex's own sign-in. */
  proxyUser?: string | null;
  /** The generated password's file, removed after the first sign-in. */
  passwordFile?: string;
  /** How a failed-login delay waits; tests record it instead. */
  sleep?: (ms: number) => Promise<void>;
  /** Checks a password; tests count how many run at once. */
  verifyPassword?: (password: string) => Promise<boolean>;
};
