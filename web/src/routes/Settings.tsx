// Settings: a section list beside (or above, on narrow screens) the open section.
import { useEffect, useRef } from "react";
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
  const row = useRef<HTMLElement>(null);
  // The open section is always visible in the scrolling row, also on a direct link.
  useEffect(() => {
    row.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [section]);
  const links = (vertical: boolean) =>
    SECTIONS.map((s) => (
      <NavLink
        key={s.path}
        to={`/settings/${s.path}`}
        className={({ isActive }) => cn("press shrink-0 rounded-1 px-3 py-1.5 text-2", vertical && "block", isActive ? "bg-ink-wash text-ink" : "text-ink-2")}
      >
        {s.label}
      </NavLink>
    ));
  return (
    <div className="flex h-dvh flex-col max-md:h-[calc(100dvh-3.5rem-env(safe-area-inset-bottom))]">
      <PageHeader title="Settings" />
      <nav ref={row} aria-label="Settings sections" className="shrink-0 overflow-x-auto border-b border-rule px-[var(--gutter)] [scrollbar-width:none] lg:hidden">
        <div className="flex w-max gap-1 py-1.5">{links(false)}</div>
      </nav>
      <div className="flex min-h-0 flex-1">
        <nav aria-label="Settings sections" className="hidden w-48 shrink-0 overflow-y-auto border-r border-rule p-3 lg:block">
          <div className="flex flex-col gap-0.5">{links(true)}</div>
        </nav>
        <div className="flex min-w-0 flex-1 flex-col">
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
      </div>
    </div>
  );
}
