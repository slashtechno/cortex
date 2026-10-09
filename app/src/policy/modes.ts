// Strict and auto mode. Strict asks before every shell command and connection write. Auto asks the review model.
// Neither is a sandbox: the box holds only the workspace, which is what limits a hijacked agent.
import type { Mode, Policy, PolicyCall } from "./types.ts";
import type { ReviewResult } from "./review.ts";

export interface PolicyDeps {
  mode(sessionId: string): Promise<Mode>;
  review(call: PolicyCall, signal?: AbortSignal): Promise<ReviewResult>;
}

export function createPolicy(deps: PolicyDeps): Policy {
  return {
    async check(call, signal) {
      // Reads through a connection and file edits in the box never ask.
      if (call.kind === "connection-read") return { run: true };
      if (call.kind === "human") return { run: false, reason: call.summary };
      if ((await deps.mode(call.sessionId)) === "strict") {
        return { run: false, reason: call.kind === "shell" ? "Strict mode asks before every shell command." : "Strict mode asks before every change made through a connection." };
      }
      const r = await deps.review(call, signal);
      return r.caution ? { run: false, reason: r.reason } : { run: true };
    },
  };
}
