// Where things live in the workspace: each folder is named by what is unique about its owner, so changing a task's or an app's project moves no files.

export const PROJECTS = "projects";
export const TASKS = "tasks";
export const APPS = "apps";

/** What belongs to a project itself: shared/ and folders the user made. */
export const projectFolder = (slug: string) => `${PROJECTS}/${slug}`;

/** A task's own folder; a child works in its parent's. */
export const taskFolder = (t: { id: string; parentId: string | null }) => `${TASKS}/${t.parentId ?? t.id}`;

/** An app's own folder: its code, its data and where it runs. */
export const appFolder = (name: string) => `${APPS}/${name}`;
