import { Link, useSearchParams } from "react-router";
import { cn } from "../lib/cn.ts";
import { api } from "../lib/api.ts";

const LINKS = [
  { to: "/", label: "Chat", withSession: true },
  { to: "/settings", label: "Settings", withSession: true },
  { to: "/skills", label: "Skills", withSession: false },
  { to: "/tools", label: "Tools", withSession: false },
  { to: "/mcp", label: "MCP", withSession: false },
  { to: "/schedule", label: "Schedule", withSession: false },
  { to: "/vault", label: "Vault", withSession: false },
];

export function Nav() {
  const [searchParams] = useSearchParams();
  const session = searchParams.get("session");

  async function logout() {
    await api.auth.logout.$post();
    window.location.reload();
  }

  return (
    <nav className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-b border-border bg-background px-3 py-2 sm:px-4">
      <div className="flex flex-wrap gap-1">
        {LINKS.map((link) => (
          <Link
            key={link.to}
            to={link.withSession && session ? `${link.to}?session=${session}` : link.to}
            className={cn(
              "rounded-md px-2 py-1.5 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground sm:px-3"
            )}
          >
            {link.label}
          </Link>
        ))}
      </div>
      <button
        onClick={logout}
        className="rounded-md px-2 py-1.5 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground sm:px-3"
      >
        Sign out
      </button>
    </nav>
  );
}
