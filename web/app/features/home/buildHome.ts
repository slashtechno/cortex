import type { Session, SessionStatus } from "@cortex/shared";
import type { HostedApp } from "../apps/types.ts";
import type { Job } from "../schedule/types.ts";

interface HomeBase {
  key: string;
  title: string;
  detail: string;
  /** Where the row opens. */
  to: string;
  at: string | null;
}

/** A chat row shows the chat list's status dot; a task or app row shows an icon. */
export type HomeItem = (HomeBase & { kind: "chat"; status: SessionStatus }) | (HomeBase & { kind: "job" | "app" });

export interface Home {
  needsYou: HomeItem[];
  working: HomeItem[];
  away: HomeItem[];
}

const titleOf = (s: Session) => s.title || "New chat";
const chatItem = (s: Session, detail: string): HomeItem => ({
  key: `chat:${s.id}`,
  kind: "chat",
  title: titleOf(s),
  detail,
  to: `/?session=${s.id}`,
  at: s.updatedAt,
  status: s.status,
});

/**
 * Sorts what exists into three lists: what waits for the user, what is working now, and what finished since `since`
 * (null on a first visit, which shows no "while you were away" list).
 */
export function buildHome({ sessions, jobs, apps, since }: { sessions: Session[]; jobs: Job[]; apps: HostedApp[]; since: string | null }): Home {
  const live = sessions.filter((s) => !s.archived);
  const needsYou: HomeItem[] = [
    ...live.filter((s) => s.status === "WAITING_FOR_CONFIRMATION").map((s) => chatItem(s, "Waiting for your approval")),
    ...live.filter((s) => s.status === "ERROR").map((s) => chatItem(s, "Stopped with an error")),
    ...jobs
      .filter((j) => j.status === "proposed")
      .map((j): HomeItem => ({ key: `job:${j.id}`, kind: "job", title: j.name, detail: "Task proposed", to: "/schedule", at: null })),
    ...apps
      .filter((a) => a.status === "proposed")
      .map((a): HomeItem => ({ key: `app:${a.id}`, kind: "app", title: a.name, detail: "App proposed", to: "/apps", at: null })),
  ];
  const working = live.filter((s) => s.status === "RUNNING").map((s) => chatItem(s, "Working"));
  const away = since
    ? live
        .filter((s) => s.status === "FINISHED" && s.updatedAt > since)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .map((s) => chatItem(s, "Finished"))
    : [];
  return { needsYou, working, away };
}
