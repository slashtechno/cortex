// Links to tasks in text: the Markdown link the composer's @ inserts, reading one back out of a message, and the @ being typed.

/** A task link's path: /t/<id>, with a #<seq> for one message. */
const PATH = /^\/t\/([\w-]+)(#\d+)?$/;
// `[title](/t/<id>)`; the title may hold escaped brackets.
const LINK = /\[((?:\\.|[^\]\\])*)\]\((\/t\/[\w-]+(?:#\d+)?)\)/g;
// An @ at the start or after a space, then what follows it on the line.
const TYPING = /(?:^|\s)@([^\n@]*)$/;

const escapeTitle = (title: string) => title.replace(/[\\[\]]/g, "\\$&");
const unescapeTitle = (title: string) => title.replace(/\\(.)/g, "$1");

/** The Markdown link to a task, as the agent's read_task accepts it. */
export const taskLinkMarkdown = (title: string, taskId: string) => `[${escapeTitle(title || "Untitled")}](/t/${taskId})`;

/** The in-app path a link names when it is a task link, else null. */
export const taskPath = (href: unknown): string | null => (typeof href === "string" && PATH.test(href) ? href : null);

// An https address on a reserved name, which never resolves: the Markdown sanitizer keeps it, where it drops a relative one.
const TASK = "https://task.cortex.invalid";
/** A task path marked for the sanitizer; `markedTask` reads it back. */
export const markTask = (path: string) => TASK + path;
export const markedTask = (href: unknown): string | null => (typeof href === "string" && href.startsWith(`${TASK}/`) ? taskPath(href.slice(TASK.length)) : null);

/** A message as text and task links, in order. */
export function splitTaskLinks(text: string): ({ text: string } | { title: string; path: string })[] {
  const out: ({ text: string } | { title: string; path: string })[] = [];
  let at = 0;
  for (const m of text.matchAll(LINK)) {
    if (m.index > at) out.push({ text: text.slice(at, m.index) });
    out.push({ title: unescapeTitle(m[1]!), path: m[2]! });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}

/** The @ being typed before the caret: where it starts and what follows it; null when the caret is not in one. */
export function mentionAt(text: string, caret: number): { start: number; query: string } | null {
  const m = text.slice(0, caret).match(TYPING);
  if (!m) return null;
  return { start: caret - m[1]!.length - 1, query: m[1]! };
}

/** The text with the @ and its query replaced by a link to the task and a space, and where the caret goes. */
export function insertTaskLink(text: string, mention: { start: number }, caret: number, hit: { taskTitle: string; taskId: string }) {
  const link = `${taskLinkMarkdown(hit.taskTitle, hit.taskId)} `;
  return { text: text.slice(0, mention.start) + link + text.slice(caret).replace(/^ /, ""), caret: mention.start + link.length };
}
