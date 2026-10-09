import type { ApprovalMode } from "@cortex/shared";

export interface Job {
  id: string;
  name: string;
  cron: string;
  goal: string;
  status: "proposed" | "approved" | "deactivated";
  runOnce: boolean;
  lastRunAt: string | null;
  nextRunAt: string | null;
  retryPending: boolean;
  provider: string | null;
  model: string | null;
  reasoningEffort: string | null;
  consecutiveFailures: number;
  allowedTools: string[] | null;
  /** Approval mode the job's runs keep. */
  mode: ApprovalMode;
  /** The project whose folder its runs work in. */
  projectId: string | null;
}
