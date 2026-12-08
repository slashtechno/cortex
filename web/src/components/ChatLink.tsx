// A link to another chat inside a message: its title with a chat glyph, opening in this tab.
import type { ReactNode } from "react";
import { Link } from "react-router";
import { MessageSquare } from "lucide-react";

export function ChatLink({ path, children }: { path: string; children: ReactNode }) {
  return (
    <Link to={path} className="underline decoration-rule-strong underline-offset-2 hover:decoration-ink">
      <MessageSquare size={13} strokeWidth={1.75} aria-hidden className="mr-1 inline align-[-2px] text-ink-3" />
      {children}
    </Link>
  );
}
