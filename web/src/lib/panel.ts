// The task page's side panel, held in the URL (`?panel=file:<path>`, `folder:<path>`, `browser`, `running` or `scheduled`): Back shows what it showed before, reload keeps it.
import { createContext, useContext, useRef } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import { APPS, PROJECTS, TASKS, type TaskItem } from "@cortex/shared";
import { marker } from "./marker.ts";
import { parent } from "./files.ts";

/** `at`: the part of a file to show, as a link names it after #: a line (L12) or a heading. */
export type Panel = { kind: "file"; path: string; at?: string } | { kind: "folder"; path: string } | { kind: "browser" } | { kind: "running" } | { kind: "scheduled" };

/** A positive line number from text, or undefined. */
export const lineNumber = (v: string | null | undefined) => {
  const n = v ? Number(v) : Number.NaN;
  return Number.isInteger(n) && n > 0 ? n : undefined;
};

/** The line an `at` names: L12, or L12-L20 for its first. */
export const lineOf = (at: string | undefined) => (at?.startsWith("L") ? lineNumber(at.slice(1).split("-")[0]) : undefined);

export function parsePanel(v: string | null, at?: string | null): Panel | null {
  if (v === "browser" || v === "running" || v === "scheduled") return { kind: v };
  const colon = v ? v.indexOf(":") : -1;
  const kind = colon > 0 ? v!.slice(0, colon) : "";
  const path = colon > 0 ? v!.slice(colon + 1) : "";
  if (!path) return null;
  if (kind === "file") return at ? { kind, path, at } : { kind, path };
  return kind === "folder" ? { kind, path } : null;
}

const panelParam = (p: Panel) => ("path" in p ? `${p.kind}:${p.path}` : p.kind);

/** The panel and its controls. Each thing opened is its own history entry, as a link is, and Close goes back past every entry the panel added. */
export function usePanel() {
  const [params] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const panel = parsePanel(params.get("panel"), params.get("at"));
  // How many history entries this page's panel added (a panel that arrived in a link added none), and whether the entry before is the tree.
  const state = location.state as { panel?: number; fromTree?: boolean } | null;
  const depth = state?.panel ?? 0;
  const withPanel = (p: Panel | null) => {
    const next = new URLSearchParams(params);
    if (p) next.set("panel", panelParam(p));
    else next.delete("panel");
    if (p?.kind === "file" && p.at) next.set("at", p.at);
    else next.delete("at");
    const q = next.toString();
    return `${location.pathname}${q ? `?${q}` : ""}`;
  };
  /** Shows another thing in place of this one: a file under its new name, or the folder a link turned out to name. */
  const replace = (p: Panel) => navigate(withPanel(p), { replace: true, state: { panel: depth } });
  return {
    panel,
    open: (p: Panel) => {
      const to = withPanel(p);
      if (to !== location.pathname + location.search) navigate(to, { state: { panel: depth + 1, fromTree: panel?.kind === "folder" && p.kind === "file" } });
    },
    replace,
    /** From a file to the folder that holds it: back when the tree is the entry before, else the tree in place. */
    up: (path: string) => (state?.fromTree ? navigate(-1) : replace({ kind: "folder", path: parent(path) })),
    close: () => (depth ? navigate(-depth) : navigate(withPanel(null), { replace: true })),
  };
}

/** Inside a task: its folder, the files its log names, and opening a workspace path or the live browser in the panel. Outside one, file links go to Files. */
export const FileLinks = createContext<{ folder: string; known: ReadonlySet<string>; open: (path: string, at?: string) => void; browser: () => void } | null>(null);

/** Every workspace file a task's log names: what its calls changed, read or wrote, and what its messages attached. */
function knownFiles(items: readonly TaskItem[], folder: string): Set<string> {
  const out = new Set<string>();
  const add = (p: unknown) => {
    const w = typeof p === "string" ? workspacePath(p, folder) : null;
    if (w) out.add(w);
  };
  for (const i of items) {
    if (i.kind === "tool") {
      for (const f of i.filesChanged ?? []) out.add(f);
      if (i.state === "ok" && (i.tool === "read" || i.tool === "write" || i.tool === "edit")) add(i.args.path);
    } else if (i.kind === "user") for (const a of i.attachments ?? []) add(a);
  }
  return out;
}
/** The task's known files, as the same set until one is added, so replies are not parsed again on every event. */
export function useKnownFiles(items: readonly TaskItem[] | undefined, folder: string | null | undefined): ReadonlySet<string> {
  const last = useRef<ReadonlySet<string>>(new Set());
  const next = folder ? knownFiles(items ?? [], folder) : new Set<string>();
  if (next.size !== last.current.size || [...next].some((f) => !last.current.has(f))) last.current = next;
  return last.current;
}

export const useFileLinks = () => useContext(FileLinks);

const FILE = marker("file");

/** A marked link to a workspace file, and to a part of it. */
export const fileHref = (path: string, at?: string) => FILE.mark(new URLSearchParams(at ? { path, at } : { path }).toString());

/** The workspace file and part a marked link names; a malformed or hand-written one that leaves projects/, tasks/ and apps/ is null. */
export function fileTarget(href: unknown): { path: string; at?: string } | null {
  const value = FILE.read(href);
  const q = value === null ? null : new URLSearchParams(value);
  const path = q?.get("path");
  if (!path || workspacePath(path, "") !== path) return null;
  const at = q!.get("at");
  return at ? { path, at } : { path };
}

export const fileOf = (href: unknown) => fileTarget(href)?.path ?? null;

/** What a link names after its path: L12 in app.py#L12. */
export const linkPart = (href: string): string | undefined => (href.includes("#") ? href.slice(href.indexOf("#") + 1) : undefined);

/** A link in a reply as a workspace path: relative to the task's folder, or absolute under /work. Null for web links and anchors. */
export function workspacePath(href: string, folder: string): string | null {
  if (!href || href.startsWith("#") || href.startsWith("//") || /^[a-z][a-z0-9+.-]*:/i.test(href)) return null;
  let clean: string;
  try {
    clean = decodeURI(href.split(/[?#]/)[0]!);
  } catch {
    return null;
  }
  const raw = clean.startsWith("/work/") ? clean.slice(6) : clean.startsWith("/") ? null : clean.startsWith(`${PROJECTS}/`) || clean.startsWith(`${TASKS}/t_`) ? clean : `${folder}/${clean}`;
  if (!raw) return null;
  const out: string[] = [];
  for (const part of raw.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!out.length) return null;
      out.pop();
    } else out.push(part);
  }
  return [PROJECTS, TASKS, APPS].includes(out[0]!) && out.length > 2 ? out.join("/") : null;
}
