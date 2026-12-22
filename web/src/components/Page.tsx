// Page furniture shared by the top-level pages and Settings: the header, segmented tabs, section titles and empty states.
import { Tabs as BaseTabs } from "@base-ui/react/tabs";
import { ChevronLeft } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { cn } from "../lib/cn.ts";
import { iconClass } from "./Form.tsx";

/** The browser tab's title, for a screen without a `PageHeader`. */
export const TabTitle = ({ title }: { title: string }) => <title>{`${title} · Cortex`}</title>;

/** `back`: the page above this one, as an arrow before the title. `tab`: the browser tab's title, when it says more. */
export function PageHeader({ title, tab = title, back, children }: { title: string; tab?: string; back?: { to: string; label: string }; children?: ReactNode }) {
  return (
    <header className={cn("flex h-14 shrink-0 items-center border-b border-rule px-[var(--gutter)]", back ? "gap-1" : "gap-3")}>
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

/** Segmented tabs on Base UI's, which move between tabs with the arrow keys. */
export function Tabs<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { value: T; label: string }[] }) {
  return (
    <BaseTabs.Root value={value} onValueChange={(v) => onChange(v as T)}>
      <BaseTabs.List className="flex w-fit rounded-2 border border-rule bg-paper-sunk p-0.5">
        {options.map((o) => (
          <BaseTabs.Tab
            key={o.value}
            value={o.value}
            className="hit h-7 rounded-1 px-3 text-2 text-ink-2 transition-colors duration-[var(--dur-instant)] hover:text-ink data-[active]:bg-raised data-[active]:text-ink data-[active]:shadow-[0_0_0_1px_var(--rule)]"
          >
            {o.label}
          </BaseTabs.Tab>
        ))}
      </BaseTabs.List>
    </BaseTabs.Root>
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

export function Empty({ title, detail, className }: { title: string; detail?: ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-1 flex-col items-center justify-center px-6 py-12 text-center", className)}>
      <p className="text-3 text-ink-2">{title}</p>
      {detail && <p className="mt-1 text-2 text-ink-3">{detail}</p>}
    </div>
  );
}

/** A page exactly as tall as the screen, above the bottom bar on phones; its body scrolls. */
export function Page({ children }: { children: ReactNode }) {
  return <div className="flex h-dvh flex-col max-md:h-[calc(100dvh-3.5rem-env(safe-area-inset-bottom))]">{children}</div>;
}

/** A scrolling page body at reading width. */
export function PageBody({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-[56rem] px-[var(--gutter)] py-6">{children}</div>
    </div>
  );
}
