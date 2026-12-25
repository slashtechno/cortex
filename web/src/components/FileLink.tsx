// A link to a workspace file: inside a task it opens the side panel, elsewhere the Files page.
import type { ReactNode } from "react";
import { Link } from "react-router";
import { useFileLinks } from "../lib/panel.ts";

/** `at`: the part of the file to show, as in Panel. */
export function FileLink({ path, at, className, title, children }: { path: string; at?: string; className?: string; title?: string; children: ReactNode }) {
  const links = useFileLinks();
  if (!links)
    return (
      <Link to={`/files?${new URLSearchParams(at ? { file: path, at } : { file: path })}`} className={className} title={title}>
        {children}
      </Link>
    );
  return (
    <a
      href={`?${new URLSearchParams(at ? { panel: `file:${path}`, at } : { panel: `file:${path}` })}`}
      className={className}
      title={title}
      onClick={(e) => {
        // A modified click opens it in a new tab, as any link does.
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        links.open(path, at);
      }}
    >
      {children}
    </a>
  );
}
