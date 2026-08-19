import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { Menu } from "lucide-react";
import { cn } from "../lib/cn.ts";
import { api } from "../lib/api.ts";
import { Button } from "./ui/button.tsx";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "./ui/sheet.tsx";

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
  const [open, setOpen] = useState(false);

  async function logout() {
    await api.auth.logout.$post();
    window.location.reload();
  }

  function linkClassName(extra?: string) {
    return cn(
      "rounded-md px-2 py-1.5 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground sm:px-3",
      extra
    );
  }

  const links = LINKS.map((link) => ({
    ...link,
    href: link.withSession && session ? `${link.to}?session=${session}` : link.to,
  }));

  return (
    <nav className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-border bg-background px-3 py-2 sm:px-4">
      {/* Full horizontal nav — sm:+ only, mobile gets the Sheet drawer below. */}
      <div className="hidden flex-wrap gap-1 sm:flex">
        {links.map((link) => (
          <Link key={link.to} to={link.href} className={linkClassName()}>
            {link.label}
          </Link>
        ))}
      </div>
      <button onClick={logout} className={cn(linkClassName(), "hidden sm:inline-block")}>
        Sign out
      </button>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger asChild>
          <Button variant="ghost" size="sm" className="sm:hidden" aria-label="Open navigation">
            <Menu className="size-5" />
          </Button>
        </SheetTrigger>
        <SheetContent side="left" className="w-64">
          <SheetHeader>
            <SheetTitle>Cortex</SheetTitle>
          </SheetHeader>
          <div className="flex flex-col gap-1 px-2">
            {links.map((link) => (
              <Link key={link.to} to={link.href} onClick={() => setOpen(false)} className={linkClassName("py-2")}>
                {link.label}
              </Link>
            ))}
            <button onClick={logout} className={linkClassName("mt-2 border-t border-border py-2 pt-3 text-left")}>
              Sign out
            </button>
          </div>
        </SheetContent>
      </Sheet>
    </nav>
  );
}
