// The task page's side panel, held in the URL (`?panel=file:<path>`, `folder:<path>` or `browser`): Back closes it, reload keeps it.
import { createContext, useContext } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router";

export type Panel = { kind: "file" | "folder"; path: string } | { kind: "browser" };

export function parsePanel(v: string | null): Panel | null {
  if (v === "browser") return { kind: "browser" };
  const m = v ? /^(file|folder):(.+)$/.exec(v) : null;
  return m ? { kind: m[1] as "file" | "folder", path: m[2]! } : null;
}

export const panelParam = (p: Panel) => (p.kind === "browser" ? "browser" : `${p.kind}:${p.path}`);

/** The panel and its controls. Opening adds a history entry only when none is open, so Back always closes it in one step. */
export function usePanel() {
  const [params] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const panel = parsePanel(params.get("panel"));
  const opened = (location.state as { panel?: boolean } | null)?.panel === true;
  const withPanel = (p: Panel | null) => {
    const next = new URLSearchParams(params);
    if (p) next.set("panel", panelParam(p));
    else next.delete("panel");
    const q = next.toString();
    return `${location.pathname}${q ? `?${q}` : ""}`;
  };
  return {
    panel,
    // A replace keeps whether this entry was pushed, so Close still knows whether Back leaves the task.
    open: (p: Panel) => navigate(withPanel(p), { replace: !!panel, state: { panel: panel ? opened : true } }),
    // A panel this page opened goes back; one that arrived in a link is removed in place.
    close: () => (opened ? navigate(-1) : navigate(withPanel(null), { replace: true })),
  };
}

/** Inside a task: its folder, and opening a workspace path or the live browser in the panel. Outside one, file links go to Files. */
export const FileLinks = createContext<{ folder: string; open: (path: string) => void; browser: () => void } | null>(null);
export const useFileLinks = () => useContext(FileLinks);

// An https address on a reserved name, which never resolves: the Markdown sanitizer keeps it, and `fileOf` reads it back.
const FILE = "https://file.cortex.invalid/";
export const fileHref = (path: string) => FILE + encodeURIComponent(path);

/** The workspace path a marked link names; a malformed or hand-written one that leaves projects/ is null. */
export function fileOf(href: unknown): string | null {
  if (typeof href !== "string" || !href.startsWith(FILE)) return null;
  try {
    const path = decodeURIComponent(href.slice(FILE.length));
    return workspacePath(path, "") === path ? path : null;
  } catch {
    return null;
  }
}

/** A link in a reply as a workspace path: relative to the task's folder, or absolute under /work. Null for web links and anchors. */
export function workspacePath(href: string, folder: string): string | null {
  if (!href || href.startsWith("#") || href.startsWith("//") || /^[a-z][a-z0-9+.-]*:/i.test(href)) return null;
  let clean: string;
  try {
    clean = decodeURI(href.split(/[?#]/)[0]!);
  } catch {
    return null;
  }
  const raw = clean.startsWith("/work/") ? clean.slice(6) : clean.startsWith("/") ? null : clean.startsWith("projects/") ? clean : `${folder}/${clean}`;
  if (!raw) return null;
  const out: string[] = [];
  for (const part of raw.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!out.length) return null;
      out.pop();
    } else out.push(part);
  }
  return out[0] === "projects" && out.length > 2 ? out.join("/") : null;
}
