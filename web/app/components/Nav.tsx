import { Link, useLocation } from "react-router";
import { toast } from "sonner";
import { LogOut, Monitor, Moon, Sun } from "lucide-react";
import { api } from "../lib/api.ts";
import { APP_NAME } from "../lib/appName.ts";
import { cn } from "../lib/cn.ts";
import { useTheme, type ThemePref } from "../lib/theme.ts";
import { Button } from "./ui/button.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover.tsx";
import { SegmentedControl } from "./SegmentedControl.tsx";

const LINKS = [
  { to: "/", label: "Chat", match: (p: string) => p === "/" || p.startsWith("/projects") },
  { to: "/inbox", label: "Inbox", match: (p: string) => p.startsWith("/inbox") },
  { to: "/mcp", label: "Connections", match: (p: string) => p.startsWith("/mcp") },
  { to: "/schedule", label: "Schedule", match: (p: string) => p.startsWith("/schedule") },
  { to: "/apps", label: "Apps", match: (p: string) => p.startsWith("/apps") },
  { to: "/vault", label: "Vault", match: (p: string) => p.startsWith("/vault") },
  { to: "/settings", label: "Settings", match: (p: string) => p.startsWith("/settings") },
];

const THEMES: { value: ThemePref; label: string }[] = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

export function Nav() {
  const { pathname } = useLocation();
  const { pref, resolved, setPref } = useTheme();
  const ThemeIcon = pref === "system" ? Monitor : resolved === "dark" ? Moon : Sun;

  async function logout() {
    try {
      await api.auth.logout.$post();
    } catch {
      toast.error("Could not sign out. Check your connection.");
      return;
    }
    window.location.reload();
  }

  return (
    <nav aria-label="Main" className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-3 border-b bg-background/90 px-3 backdrop-blur sm:px-4">
      <Link to="/" className="focus-ring hidden shrink-0 rounded text-sm font-semibold tracking-tight lg:block">
        {APP_NAME}
      </Link>
      {/* Scrolls sideways inside the bar on a narrow phone; the page itself never does. */}
      <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none]">
        {LINKS.map((l) => {
          const active = l.match(pathname);
          return (
            <Link
              key={l.to}
              to={l.to}
              aria-current={active ? "page" : undefined}
              className={cn(
                "focus-ring shrink-0 rounded-full px-3 py-1.5 text-sm font-medium transition-colors",
                active ? "bg-foreground/90 text-background" : "text-muted-foreground hover:bg-muted hover:text-foreground"
              )}
            >
              {l.label}
            </Link>
          );
        })}
      </div>
      <Popover>
        <PopoverTrigger asChild>
          <Button variant="ghost" size="sm" className="h-9 w-9 shrink-0 px-0" aria-label="Appearance and account">
            <ThemeIcon />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="grid w-60 gap-3">
          <div className="grid gap-1.5">
            <p className="text-xs font-medium text-muted-foreground">Appearance</p>
            <SegmentedControl compact label="Theme" value={pref} onChange={setPref} options={THEMES} className="w-fit" />
          </div>
          <Button variant="outline" size="sm" className="justify-start gap-2" onClick={() => void logout()}>
            <LogOut className="size-3.5" /> Sign out
          </Button>
        </PopoverContent>
      </Popover>
    </nav>
  );
}
