// What the routes are given. Routes only translate; behavior lives in tasks, runner, auth and store.
import type { Delta } from "@cortex/shared";
import type { Store } from "../store/index.ts";
import type { Tasks } from "../tasks/index.ts";
import type { Runner } from "../runner/index.ts";
import type { ModelProvider } from "../ports/model.ts";
import type { Box } from "../ports/box.ts";
import type { ProxyCheck } from "./peer.ts";

export type ApiDeps = {
  hosts: Set<string>;
  store: Store;
  tasks: Tasks;
  runner: Runner;
  model: ModelProvider;
  box: Box;
  deltas: Map<string, Delta>;
  onDelta: Set<(taskId: string, d: Delta | null) => void>;
  /** The gateway. When set, only it (and loopback, for the healthcheck) may call the API, and only its X-Forwarded-For counts. */
  proxy?: ProxyCheck;
  /** Core's own bind address: its healthcheck calls from there. */
  self?: ProxyCheck;
  secureCookies?: boolean;
  /** The generated password's file, removed after the first sign-in. */
  passwordFile?: string;
};
