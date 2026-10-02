import { useEffect, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router";
import { Menu } from "lucide-react";
import { cn } from "../lib/cn.ts";
import { api } from "../lib/api.ts";
import { APP_NAME } from "../lib/appName.ts";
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
  // An approved skill can fail its integrity check without its status changing, so the count is
  // re-checked on every navigation and flagged here, not only on the Skills page.
  const [brokenSkillCount, setBrokenSkillCount] = useState(0);
  const location = useLocation();

  useEffect(() => {
    api.skills
      .$get()
      .then(async (r) => {
        if (!r.ok) return;
        const skills = (await r.json()) as { integrityOk: boolean | null }[];
        setBrokenSkillCount(skills.filter((s) => s.integrityOk === false).length);
      })
      .catch(() => {
        // The dot is advisory; the Skills page reports the real state.
      });
  }, [location.pathname]);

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

  function brokenSkillsDot() {
    if (brokenSkillCount === 0) return null;
    return (
      <span
        role="img"
        className="ml-1 inline-block size-1.5 rounded-full bg-destructive align-middle"
        aria-label={`${brokenSkillCount} approved skill${brokenSkillCount === 1 ? "" : "s"} won't load`}
        title={`${brokenSkillCount} approved skill${brokenSkillCount === 1 ? "" : "s"} won't load — its files no longer match what was approved. See Skills.`}
      />
    );
  }

  return (
    <nav className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-border bg-background px-3 py-2 sm:px-4">
      {/* Full horizontal nav — sm:+ only, mobile gets the Sheet drawer below. */}
      <div className="hidden flex-wrap gap-1 sm:flex">
        {links.map((link) => (
          <Link key={link.to} to={link.href} className={linkClassName()}>
            {link.label}
            {link.to === "/skills" && brokenSkillsDot()}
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
            <SheetTitle>{APP_NAME}</SheetTitle>
          </SheetHeader>
          <div className="flex flex-col gap-1 px-2">
            {links.map((link) => (
              <Link key={link.to} to={link.href} onClick={() => setOpen(false)} className={linkClassName("py-2")}>
                {link.label}
                {link.to === "/skills" && brokenSkillsDot()}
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
