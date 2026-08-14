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
    <nav className="sticky top-0 z-10 flex items-center justify-between border-b border-border bg-background px-4 py-2">
      <div className="flex gap-1">
        {LINKS.map((link) => (
          <Link
            key={link.to}
            to={link.withSession && session ? `${link.to}?session=${session}` : link.to}
            className={cn(
              "rounded-md px-3 py-1.5 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
            )}
          >
            {link.label}
          </Link>
        ))}
      </div>
      <button
        onClick={logout}
        className="rounded-md px-3 py-1.5 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        Sign out
      </button>
    </nav>
  );
}
