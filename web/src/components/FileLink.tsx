// A link to a workspace file: inside a task it opens the side panel, elsewhere the Files page.
import type { ReactNode } from "react";
import { Link } from "react-router";
import { useFileLinks } from "../lib/panel.ts";

/** `line`: the line to show, from a link such as app.py:12. */
export function FileLink({ path, line, className, title, children }: { path: string; line?: number; className?: string; title?: string; children: ReactNode }) {
  const links = useFileLinks();
  if (!links)
    return (
      <Link to={`/files?${new URLSearchParams(line ? { file: path, line: String(line) } : { file: path })}`} className={className} title={title}>
        {children}
      </Link>
    );
  return (
    <a
      href={`?${new URLSearchParams(line ? { panel: `file:${path}`, line: String(line) } : { panel: `file:${path}` })}`}
      className={className}
      title={title}
      onClick={(e) => {
        // A modified click opens it in a new tab, as any link does.
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        links.open(path, line);
      }}
    >
      {children}
    </a>
  );
}
