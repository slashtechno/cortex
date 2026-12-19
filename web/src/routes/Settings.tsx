// Settings: a grouped section list beside the open section; on narrow screens the list is its own page that drills in.
import { iconClass } from "../components/Form.tsx";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Link, NavLink, Navigate, Outlet, useLocation } from "react-router";
import { cn } from "../lib/cn.ts";
import { useMedia } from "../lib/hooks.ts";
import { PageBody, PageHeader } from "../components/Page.tsx";
import { SignOut } from "../components/Shell.tsx";

export const GROUPS = [
  {
    label: "Agent",
    sections: [
      { path: "models", label: "Models" },
      { path: "connections", label: "Connections" },
      { path: "memory", label: "Memory & skills" },
      { path: "permissions", label: "Permissions" },
    ],
  },
  {
    label: "System",
    sections: [
      { path: "general", label: "General" },
      { path: "access", label: "Access" },
      { path: "storage", label: "Storage" },
      { path: "limits", label: "Limits" },
    ],
  },
  {
    label: "You",
    sections: [
      { path: "account", label: "Account" },
      { path: "notifications", label: "Notifications" },
    ],
  },
] as const;
const SECTIONS = GROUPS.flatMap((g) => [...g.sections]);

function SectionList({ wide }: { wide: boolean }) {
  return (
    <nav aria-label="Settings sections" className={wide ? "w-48 shrink-0 overflow-y-auto border-r border-rule p-3" : "px-[var(--gutter)] py-3"}>
      {GROUPS.map((g) => (
        <div key={g.label} className="mb-3">
          <h2 className="px-3 py-1 text-2 font-medium text-ink-3">{g.label}</h2>
          {g.sections.map((s) => (
            <NavLink
              key={s.path}
              to={`/settings/${s.path}`}
              className={({ isActive }) =>
                cn(
                  "press flex items-center rounded-1 px-3",
                  wide ? "py-1.5 text-2" : "h-[var(--row)] border-b border-rule text-3",
                  isActive ? "bg-ink-wash text-ink" : wide ? "text-ink-2" : "text-ink",
                )
              }
            >
              <span className="flex-1">{s.label}</span>
              {!wide && <ChevronRight size={16} strokeWidth={1.75} aria-hidden className="text-ink-3" />}
            </NavLink>
          ))}
        </div>
      ))}
      {!wide && <SignOut className="mt-6 border-t border-rule pt-2" />}
    </nav>
  );
}

export function Settings() {
  const section = useLocation().pathname.split("/")[2];
  // A skill's editor sits under Memory & skills.
  const title = SECTIONS.find((s) => s.path === (section === "skills" ? "memory" : section))?.label;
  const wide = useMedia("(min-width: 1024px)");
  // A wide screen always has a section open; a narrow one starts at the list.
  if (!section && wide) return <Navigate to={`/settings/${SECTIONS[0]!.path}`} replace />;
  return (
    <div className="flex h-dvh flex-col max-md:h-[calc(100dvh-3.5rem-env(safe-area-inset-bottom))]">
      {wide || !title ? (
        <PageHeader title="Settings" />
      ) : (
        <header className="flex h-14 shrink-0 items-center gap-1 border-b border-rule px-[var(--gutter)]">
          <Link to="/settings" aria-label="Settings" className={cn(iconClass("lg"), "-ml-2 text-ink-2")}>
            <ChevronLeft size={18} strokeWidth={1.75} aria-hidden />
          </Link>
          <h1 className="flex-1 text-4 font-semibold tracking-tight">{title}</h1>
        </header>
      )}
      <div className="flex min-h-0 flex-1">
        {wide && <SectionList wide />}
        <div className="flex min-w-0 flex-1 flex-col">
          {section ? (
            <PageBody>
              {wide && <h2 className="sr-only">{title}</h2>}
              <Outlet />
            </PageBody>
          ) : (
            <div className="min-h-0 flex-1 overflow-y-auto">
              <SectionList wide={false} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
