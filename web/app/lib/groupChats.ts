import type { Project, Session } from "@cortex/shared";

export interface ChatGroup {
  // Project id, or "none" for chats on their own.
  key: string;
  project: Project | null;
  chats: Session[];
}

export interface GroupedChats {
  groups: ChatGroup[];
  // Runs started by a schedule or heartbeat, kept apart so they do not bury your own chats.
  scheduled: Session[];
  archivedCount: number;
}

const newest = (chats: Session[]) => chats.reduce((t, c) => Math.max(t, Date.parse(c.updatedAt)), 0);

/** Chats under their project with a count, then the chats with no project last. Archived chats and projects hide unless asked for. */
export function groupChats(sessions: Session[], projects: Project[], opts: { showArchived: boolean }): GroupedChats {
  const archivedCount = sessions.filter((s) => s.archived).length + projects.filter((p) => p.archived).length;
  const visible = sessions.filter((s) => opts.showArchived || !s.archived);
  const own = visible.filter((s) => s.trigger === "chat");
  const scheduled = visible.filter((s) => s.trigger !== "chat");

  const byProject = new Map<string, Session[]>();
  for (const s of own) if (s.projectId) byProject.set(s.projectId, [...(byProject.get(s.projectId) ?? []), s]);

  const groups: ChatGroup[] = projects
    .filter((p) => opts.showArchived || !p.archived)
    .map((p) => ({ key: p.id, project: p, chats: byProject.get(p.id) ?? [] }))
    .sort((a, b) => newest(b.chats) - newest(a.chats) || Date.parse(b.project!.createdAt) - Date.parse(a.project!.createdAt));

  // A chat whose project is archived and hidden still shows, under "No project", rather than vanishing.
  const known = new Set(groups.map((g) => g.key));
  const loose = own.filter((s) => !s.projectId || !known.has(s.projectId));
  groups.push({ key: "none", project: null, chats: loose });
  return { groups, scheduled, archivedCount };
}

/** Chats in the order the sidebar shows them, for moving to the previous or next one. */
export function chatOrder(grouped: GroupedChats): Session[] {
  return [...grouped.groups.flatMap((g) => g.chats), ...grouped.scheduled];
}
