import type { Session } from "@cortex/shared";
import type { HostedApp } from "../apps/types.ts";
import type { Job } from "../schedule/types.ts";

export type HomeKind = "approval" | "error" | "job" | "app" | "running" | "finished";

export interface HomeItem {
  key: string;
  kind: HomeKind;
  title: string;
  detail: string;
  /** Where the row opens. */
  to: string;
  at: string | null;
}

export interface Home {
  needsYou: HomeItem[];
  working: HomeItem[];
  away: HomeItem[];
}

const titleOf = (s: Session) => s.title || "New chat";
const chatItem = (s: Session, kind: HomeKind, detail: string): HomeItem => ({
  key: `chat:${s.id}`,
  kind,
  title: titleOf(s),
  detail,
  to: `/?session=${s.id}`,
  at: s.updatedAt,
});

/**
 * Sorts what exists into three lists: what waits for the user, what is working now, and what finished since `since`
 * (null on a first visit, which shows no "while you were away" list).
 */
export function buildHome({ sessions, jobs, apps, since }: { sessions: Session[]; jobs: Job[]; apps: HostedApp[]; since: string | null }): Home {
  const live = sessions.filter((s) => !s.archived);
  const needsYou: HomeItem[] = [
    ...live.filter((s) => s.status === "WAITING_FOR_CONFIRMATION").map((s) => chatItem(s, "approval", "Waiting for your approval")),
    ...live.filter((s) => s.status === "ERROR").map((s) => chatItem(s, "error", "Stopped with an error")),
    ...jobs
      .filter((j) => j.status === "proposed")
      .map((j): HomeItem => ({ key: `job:${j.id}`, kind: "job", title: j.name, detail: "Task proposed", to: "/schedule", at: null })),
    ...apps
      .filter((a) => a.status === "proposed")
      .map((a): HomeItem => ({ key: `app:${a.id}`, kind: "app", title: a.name, detail: "App proposed", to: "/apps", at: null })),
  ];
  const working = live.filter((s) => s.status === "RUNNING").map((s) => chatItem(s, "running", "Working"));
  const away = since
    ? live
        .filter((s) => s.status === "FINISHED" && s.updatedAt > since)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .map((s) => chatItem(s, "finished", "Finished"))
    : [];
  return { needsYou, working, away };
}
