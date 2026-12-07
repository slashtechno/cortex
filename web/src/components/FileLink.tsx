// A link to a workspace file: inside a task it opens the side panel, elsewhere the Files page.
import type { ReactNode } from "react";
import { Link } from "react-router";
import { useFileLinks } from "../lib/panel.ts";

export function FileLink({ path, className, title, children }: { path: string; className?: string; title?: string; children: ReactNode }) {
  const links = useFileLinks();
  if (!links)
    return (
      <Link to={`/files?file=${encodeURIComponent(path)}`} className={className} title={title}>
        {children}
      </Link>
    );
  return (
    <a
      href={`?panel=${encodeURIComponent(`file:${path}`)}`}
      className={className}
      title={title}
      onClick={(e) => {
        // A modified click opens it in a new tab, as any link does.
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        links.open(path);
      }}
    >
      {children}
    </a>
  );
}
