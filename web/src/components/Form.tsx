// Form primitives on Base UI: labelled fields, text inputs, selects with groups, switches, buttons and a dialog.
import { useId, type ComponentProps, type ReactNode } from "react";
import { Select as Base } from "@base-ui/react/select";
import { Switch as BaseSwitch } from "@base-ui/react/switch";
import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import { Check, ChevronsUpDown, X } from "lucide-react";
import { cn } from "../lib/cn.ts";

const control = "h-9 w-full min-w-0 rounded-1 border border-rule-strong bg-raised px-2.5 text-3 text-ink outline-none placeholder:text-ink-3 focus:border-ink aria-[invalid=true]:border-fail";

/** A label above its control, a quiet hint below, and an error that replaces the hint. */
export function Field({
  label,
  hint,
  error,
  children,
  id,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: string | null;
  children: (id: string, describedBy: string | undefined) => ReactNode;
  id?: string;
}) {
  const auto = useId();
  const fid = id ?? auto;
  const note = error || hint ? `${fid}-note` : undefined;
  return (
    // Rows keep their own height, so a field beside a taller one (one with a hint) still lines up with it.
    <div className="grid content-start gap-1">
      <label htmlFor={fid} className="text-2 font-medium text-ink">
        {label}
      </label>
      {children(fid, note)}
      {error ? (
        <p id={note} role="alert" className="text-2 text-fail">
          {error}
        </p>
      ) : hint ? (
        <p id={note} className="text-2 text-ink-3">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function TextInput({ className, invalid, ...p }: ComponentProps<"input"> & { invalid?: boolean }) {
  return <input aria-invalid={invalid || undefined} className={cn(control, className)} {...p} />;
}

/** `tags`: short mono words shown right of the label, in the list and on the closed control. */
export type Option = { value: string; label: ReactNode; detail?: ReactNode; tags?: string[] };

// Tags give way before the label does.
const Tags = ({ tags }: { tags: string[] }) => <span className="min-w-0 shrink-[99] truncate font-mono text-1 text-ink-3">{tags.join(" · ")}</span>;
export type OptionGroup = { label: string; options: Option[] };

/** A select whose options may be grouped (models by provider). `value` "" shows the placeholder. */
export function Select({
  id,
  value,
  onChange,
  groups,
  placeholder,
  mono,
  disabled,
  className,
  label,
}: {
  id?: string;
  value: string;
  onChange: (v: string) => void;
  groups: OptionGroup[];
  placeholder?: string;
  mono?: boolean;
  disabled?: boolean;
  className?: string;
  label?: string;
}) {
  const options = groups.flatMap((g) => g.options);
  const items = options.map((o) => ({ value: o.value, label: o.label }));
  const chosen = options.find((o) => o.value === value);
  return (
    <Base.Root items={items} value={value || null} onValueChange={(v) => v !== null && onChange(String(v))} disabled={disabled}>
      <Base.Trigger id={id} aria-label={label} className={cn(control, "inline-flex items-center justify-between gap-2 text-left data-[disabled]:opacity-50", mono && "font-mono text-2", className)}>
        <Base.Value className="mr-auto min-w-0 truncate data-[placeholder]:text-ink-3" placeholder={placeholder ?? "Choose"} />
        {chosen?.tags?.length ? <Tags tags={chosen.tags} /> : null}
        <Base.Icon className="shrink-0 text-ink-3">
          <ChevronsUpDown size={14} strokeWidth={1.75} aria-hidden />
        </Base.Icon>
      </Base.Trigger>
      <Base.Portal>
        <Base.Positioner sideOffset={4} alignItemWithTrigger={false} className="z-50 outline-none">
          <Base.Popup className="max-h-[min(24rem,var(--available-height))] min-w-[var(--anchor-width)] overflow-y-auto rounded-2 border border-rule-strong bg-raised p-1 shadow-float outline-none transition-opacity duration-[var(--dur-fast)] data-[ending-style]:opacity-0 data-[starting-style]:opacity-0">
            {groups.map((g) => (
              <Base.Group key={g.label} className="[&+&]:mt-1 [&+&]:border-t [&+&]:border-rule [&+&]:pt-1">
                {groups.length > 1 || g.label ? <Base.GroupLabel className="px-2.5 py-1 font-mono text-1 text-ink-3">{g.label}</Base.GroupLabel> : null}
                {g.options.map((o) => (
                  <Base.Item
                    key={o.value}
                    value={o.value}
                    className={cn(
                      "grid min-h-[var(--row)] cursor-default grid-cols-[1rem_minmax(0,1fr)] items-center gap-2 rounded-1 px-2.5 text-3 text-ink outline-none select-none data-[highlighted]:bg-ink-wash",
                      mono && "font-mono text-2",
                    )}
                  >
                    <Base.ItemIndicator className="col-start-1">
                      <Check size={14} strokeWidth={1.75} aria-hidden />
                    </Base.ItemIndicator>
                    <span className="col-start-2 min-w-0">
                      <span className="flex items-baseline gap-3">
                        <Base.ItemText className="block min-w-0 flex-1 truncate">{o.label}</Base.ItemText>
                        {o.tags?.length ? <Tags tags={o.tags} /> : null}
                      </span>
                      {o.detail && <span className="block font-sans text-1 text-ink-3">{o.detail}</span>}
                    </span>
                  </Base.Item>
                ))}
              </Base.Group>
            ))}
          </Base.Popup>
        </Base.Positioner>
      </Base.Portal>
    </Base.Root>
  );
}

export function Switch({ checked, onChange, label, disabled, id }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean; id?: string }) {
  return (
    <BaseSwitch.Root
      id={id}
      aria-label={label}
      checked={checked}
      disabled={disabled}
      onCheckedChange={(v) => onChange(v)}
      className="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border border-rule-strong bg-paper-sunk p-0.5 transition-colors duration-[var(--dur-fast)] data-[checked]:border-ink data-[checked]:bg-ink data-[disabled]:opacity-50"
    >
      <BaseSwitch.Thumb className="block size-3.5 rounded-full bg-ink-3 transition-[translate,background-color] duration-[var(--dur-fast)] ease-[var(--ease-out)] data-[checked]:translate-x-4 data-[checked]:bg-paper" />
    </BaseSwitch.Root>
  );
}

const BUTTON = {
  primary: "h-9 rounded-1 bg-ink px-4 text-3 font-medium text-paper disabled:opacity-40",
  quiet: "press h-9 rounded-1 px-3 text-3 text-ink-2 disabled:opacity-40",
  outline: "press h-9 rounded-1 border border-rule-strong px-3 text-3 text-ink disabled:opacity-40",
  danger: "press h-9 rounded-1 px-3 text-3 text-fail disabled:opacity-40",
} as const;

export function Button({ variant = "outline", className, ...p }: ComponentProps<"button"> & { variant?: keyof typeof BUTTON }) {
  return <button type="button" className={cn("inline-flex shrink-0 items-center justify-center gap-1.5", BUTTON[variant], className)} {...p} />;
}

/** A centered dialog on wide screens, a sheet from the bottom on narrow ones. */
export function Dialog({ open, onOpenChange, title, children }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; children: ReactNode }) {
  return (
    <BaseDialog.Root open={open} onOpenChange={onOpenChange}>
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className="fixed inset-0 z-50 bg-[oklch(0_0_0/0.3)] transition-opacity duration-[var(--dur-sheet)] data-[ending-style]:opacity-0 data-[ending-style]:duration-[var(--dur-base)] data-[starting-style]:opacity-0" />
        <BaseDialog.Popup className="fixed inset-x-0 bottom-0 z-50 max-h-[90dvh] overflow-y-auto rounded-t-sheet border border-rule-strong bg-raised p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-float transition-[opacity,translate] duration-[var(--dur-sheet)] ease-[var(--ease-drawer)] data-[ending-style]:translate-y-4 data-[ending-style]:opacity-0 data-[starting-style]:translate-y-4 data-[starting-style]:opacity-0 sm:inset-x-auto sm:top-1/2 sm:bottom-auto sm:left-1/2 sm:w-[min(30rem,calc(100vw-2rem))] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2 sm:data-[ending-style]:translate-y-[-48%] sm:data-[starting-style]:translate-y-[-48%]">
          <div className="mb-4 flex items-center gap-2">
            <BaseDialog.Title className="flex-1 text-4 font-semibold">{title}</BaseDialog.Title>
            <BaseDialog.Close aria-label="Close" className="press -mr-2 inline-flex size-8 items-center justify-center rounded-1 text-ink-3">
              <X size={16} strokeWidth={1.75} aria-hidden />
            </BaseDialog.Close>
          </div>
          {children}
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}

/** A row in a settings list: content on the left, controls on the right, stacking on narrow screens. */
/** `stack`: on phones the aside takes its own full-width line, for wide controls such as selects. */
export function Row({ children, aside, stack, className }: { children: ReactNode; aside?: ReactNode; stack?: boolean; className?: string }) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-rule py-3", className)}>
      <div className="min-w-0 flex-1 basis-60">{children}</div>
      {aside && <div className={cn("flex shrink-0 flex-wrap items-center gap-2", stack && "max-sm:w-full")}>{aside}</div>}
    </div>
  );
}

/** Runs an async action, keeping its error for display and a busy flag for the button. */
export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
