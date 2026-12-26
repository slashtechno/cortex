// Environment variables: every command in a project a variable is available in gets it. Commands share one user, so another task can read a running one's.
import { FieldError, type VariableSummary } from "@cortex/shared";
import type { Store } from "../store/index.ts";
import type { Vault } from "./index.ts";

export class VariableRefused extends FieldError {}

export type Variables = ReturnType<typeof createVariables>;

const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
// Names the box, the shell or the loader already use; every command gets a variable, so one of these would break them all.
const RESERVED = new Set([
  "PATH",
  "HOME",
  "PWD",
  "SHELL",
  "USER",
  "TERM",
  "LANG",
  "HOSTNAME",
  "OLDPWD",
  "IFS",
  "PS1",
  "BASH_ENV",
  "ENV",
  "SHELLOPTS",
  "BASHOPTS",
  "LD_PRELOAD",
  "LD_LIBRARY_PATH",
  "PORT",
]);

function refusal(name: string): string | null {
  if (!NAME.test(name)) return "Use letters, digits and underscores, starting with a letter or underscore (at most 64).";
  if (RESERVED.has(name) || /^(CORTEX|BOX)_/.test(name)) return `${name} is reserved.`;
  return null;
}

export function createVariables(o: { store: Store; vault: Vault }) {
  const { store, vault } = o;
  return {
    list: (): VariableSummary[] => store.variables().map((v) => ({ id: v.id, name: v.name, updatedAt: v.updatedAt, projectIds: store.projectsOf("variable", v.id) })),

    set(name: string, value: string): string {
      const bad = refusal(name);
      if (bad) throw new VariableRefused(bad, "name");
      if (!value) throw new VariableRefused("The value is empty.", "value");
      if (value.includes("\0")) throw new VariableRefused("The value has a character a variable cannot hold.", "value");
      return store.tx(() => store.putVariable(name, vault.seal(value)));
    },

    setProjects: (id: string, projectIds: string[]) => store.tx(() => store.setProjectsOf("variable", id, projectIds)),
    remove: (id: string) => store.deleteVariable(id),

    /** What a task is told: the names its commands have. */
    names: (projectId: string): string[] => store.projectVariables(projectId).map((v) => v.name),
    /** The environment of a project's commands. */
    env: (projectId: string): Record<string, string> => Object.fromEntries(store.projectVariables(projectId).map((v) => [v.name, vault.open(v.value)])),
  };
}
