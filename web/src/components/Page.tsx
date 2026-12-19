// Page furniture shared by the top-level pages and Settings: the header, segmented tabs, section titles and empty states.
import { Tabs as BaseTabs } from "@base-ui/react/tabs";
import type { ReactNode } from "react";
import { cn } from "../lib/cn.ts";

export function PageHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className="flex h-14 shrink-0 items-center gap-3 border-b border-rule px-[var(--gutter)]">
      <h1 className="flex-1 text-4 font-semibold tracking-tight">{title}</h1>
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

export function SectionTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mt-8 mb-2 flex items-baseline gap-3 first:mt-0 [.sr-only+&]:mt-0 [section:not(:first-child)>&]:mt-8">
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

/** A scrolling page body at reading width. */
export function PageBody({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-[56rem] px-[var(--gutter)] py-6">{children}</div>
    </div>
  );
}
