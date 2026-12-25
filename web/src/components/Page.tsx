// Page furniture shared by the top-level pages and Settings: the header, section titles, and the loading, error and empty states.
import { ChevronLeft } from "lucide-react";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { Link, useLocation } from "react-router";
import { loadError } from "../lib/api.ts";
import { cn } from "../lib/cn.ts";
import { FormError, iconClass } from "./Form.tsx";

/** The browser tab's title, for a screen without a `PageHeader`. */
export const TabTitle = ({ title }: { title: string }) => <title>{`${title} · Cortex`}</title>;

/** `back`: the page above this one, as an arrow before the title. `tab`: the browser tab's title, when it says more. */
export function PageHeader({ title, tab = title, back, children }: { title: string; tab?: string; back?: { to: string; label: string }; children?: ReactNode }) {
  return (
    <header className={cn("sticky top-0 z-10 flex h-14 shrink-0 items-center border-b bg-paper border-rule px-[var(--gutter)]", back ? "gap-1" : "gap-3")}>
      <TabTitle title={tab} />
      {back && (
        <Link to={back.to} aria-label={back.label} title={back.label} className={cn(iconClass("lg"), "-ml-2")}>
          <ChevronLeft size={18} strokeWidth={1.75} aria-hidden />
        </Link>
      )}
      <h1 className="min-w-0 flex-1 truncate text-4 font-semibold tracking-tight">{title}</h1>
      {children}
    </header>
  );
}

/** A section's heading, the same height with or without `aside`, whose buttons are size `sm`. */
export function SectionTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mt-6 flex min-h-9 items-center gap-3 first:mt-0 [.sr-only+&]:mt-0 [section:not(:first-child)>&]:mt-6">
      <h2 className="flex-1 text-2 font-medium text-ink-2">{children}</h2>
      {aside}
    </div>
  );
}

/** The one placeholder while a page's data is on its way. */
export const Loading = ({ className }: { className?: string }) => <p className={cn("text-2 text-ink-3", className)}>Loading</p>;

/** A query's load error, or Loading until it has data; nothing once it has. */
export function LoadState({ of, className }: { of: Parameters<typeof loadError>[0]; className?: string }) {
  const error = loadError(of);
  if (error) return <FormError error={error} className={className} />;
  return of.data === undefined ? <Loading className={className} /> : null;
}

export function Empty({ title, detail, className }: { title: string; detail?: ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-1 flex-col items-center justify-center px-6 py-12 text-center", className)}>
      <p className="text-3 text-ink-2">{title}</p>
      {detail && <p className="mt-1 text-2 text-ink-3">{detail}</p>}
    </div>
  );
}

/** Where each history entry's page was scrolled to: the browser restores the window's place, not a box's. */
const places = new Map<string, number>();

/** A scrolling page body, at reading width unless `className` sets another. Back returns to where it was; another page starts at the top. */
export function PageBody({ children, className }: { children: ReactNode; className?: string }) {
  const { key, pathname } = useLocation();
  const box = useRef<HTMLDivElement>(null);
  // By page, not entry: a filter in the address changes only the entry.
  useLayoutEffect(() => {
    box.current!.scrollTop = places.get(key) ?? 0;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);
  return (
    <div ref={box} onScroll={(e) => places.set(key, e.currentTarget.scrollTop)} className="min-h-0 flex-1 overflow-y-auto">
      <div className={cn("mx-auto w-full max-w-[56rem] px-[var(--gutter)] py-6", className)}>{children}</div>
    </div>
  );
}
