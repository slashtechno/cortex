// Settings: a section list beside (or above, on narrow screens) the open section.
import { NavLink, Outlet, useLocation } from "react-router";
import { cn } from "../lib/cn.ts";
import { PageBody, PageHeader } from "../components/Page.tsx";
import { SignOut } from "../components/Shell.tsx";

export const SECTIONS = [
  { path: "providers", label: "Providers" },
  { path: "models", label: "Models" },
  { path: "connections", label: "Connections" },
  { path: "memory", label: "Memory" },
  { path: "notifications", label: "Notifications" },
  { path: "secrets", label: "Secrets" },
  { path: "rules", label: "Rules" },
  { path: "limits", label: "Limits" },
  { path: "access", label: "Access" },
  { path: "storage", label: "Storage" },
  { path: "account", label: "Account" },
  { path: "about", label: "About" },
] as const;

export function Settings() {
  const section = useLocation().pathname.split("/")[2];
  const title = SECTIONS.find((s) => s.path === section)?.label ?? "Settings";
  return (
    <div className="flex h-dvh flex-col max-md:h-[calc(100dvh-3.5rem-env(safe-area-inset-bottom))]">
      <PageHeader title="Settings" />
      <nav aria-label="Settings sections" className="shrink-0 overflow-x-auto border-b border-rule px-[var(--gutter)] [scrollbar-width:none]">
        <div className="mx-auto flex w-full max-w-[56rem] gap-1 py-1.5 md:flex-wrap">
          {SECTIONS.map((s) => (
            <NavLink key={s.path} to={`/settings/${s.path}`} className={({ isActive }) => cn("press shrink-0 rounded-1 px-3 py-1.5 text-2", isActive ? "bg-ink-wash text-ink" : "text-ink-2")}>
              {s.label}
            </NavLink>
          ))}
        </div>
      </nav>
      <PageBody>
        <h2 className="sr-only">{title}</h2>
        <Outlet />
        {section === "account" && (
          <div className="mt-10 border-t border-rule pt-2 md:hidden">
            <SignOut />
          </div>
        )}
      </PageBody>
    </div>
  );
}
