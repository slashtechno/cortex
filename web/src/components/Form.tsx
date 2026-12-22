// Form primitives on Base UI: labelled fields, text inputs, selects with groups, switches, checkboxes, buttons and a dialog.
import { useId, useRef, type ComponentProps, type ReactNode } from "react";
import { Switch as BaseSwitch } from "@base-ui/react/switch";
import { Checkbox as BaseCheckbox } from "@base-ui/react/checkbox";
import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import { Check, Minus, TriangleAlert, X, type LucideIcon } from "lucide-react";
import { cn } from "../lib/cn.ts";
import { ApiError } from "../lib/api.ts";
import { area, backdrop, control } from "../lib/control.ts";
import { errorText } from "../lib/format.ts";

export { Select, type Option, type OptionGroup } from "./Select.tsx";

/** A label above its control, a quiet hint below, and an error that replaces the hint. */
export function Field({
  label,
  hint,
  error,
  children,
}: {
  label: ReactNode;
  hint?: ReactNode;
  /** A message, or a failed request's error. */
  error?: unknown;
  children: (id: string, describedBy: string | undefined) => ReactNode;
}) {
  const fid = useId();
  const note = error || hint ? `${fid}-note` : undefined;
  return (
    // Rows keep their own height, so a field beside a taller one (one with a hint) still lines up with it.
    <div className="grid content-start gap-1">
      <label htmlFor={fid} className="text-2 font-medium text-ink">
        {label}
      </label>
      {children(fid, note)}
      {error ? (
        <p id={note} role="alert" className="text-2 wrap-anywhere text-fail">
          {errorText(error)}
        </p>
      ) : hint ? (
        <p id={note} className="text-2 text-ink-3">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

const MACHINE_TEXT = { spellCheck: false, autoComplete: "off", autoCapitalize: "off" } as const;

/** `mono`: text for a machine, such as a name, an address or a pattern, which the browser leaves uncorrected. */
export function TextInput({ className, invalid, mono, ...p }: ComponentProps<"input"> & { invalid?: boolean; mono?: boolean }) {
  return <input aria-invalid={invalid || undefined} className={cn(control, mono && "font-mono text-2", className)} {...(mono && MACHINE_TEXT)} {...p} />;
}

export function TextArea({ className, invalid, ...p }: ComponentProps<"textarea"> & { invalid?: boolean }) {
  return <textarea aria-invalid={invalid || undefined} className={cn(area, className)} {...p} />;
}

export function Switch({ checked, onChange, label, disabled, id }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean; id?: string }) {
  return (
    <BaseSwitch.Root
      id={id}
      aria-label={label}
      checked={checked}
      disabled={disabled}
      onCheckedChange={(v) => onChange(v)}
      className="hit relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border border-rule-strong bg-paper-sunk p-0.5 transition-colors duration-[var(--dur-fast)] data-[checked]:border-ink data-[checked]:bg-ink data-[disabled]:opacity-50"
    >
      <BaseSwitch.Thumb className="block size-3.5 rounded-full bg-ink-3 transition-[translate,background-color] duration-[var(--dur-fast)] ease-[var(--ease-out)] data-[checked]:translate-x-4 data-[checked]:bg-paper" />
    </BaseSwitch.Root>
  );
}

/** `mixed`: some but not all of a group, shown as a dash. */
export function Checkbox({
  checked,
  mixed,
  onChange,
  label,
  disabled,
  className,
}: {
  checked: boolean;
  mixed?: boolean;
  onChange: (v: boolean) => void;
  label: string;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <BaseCheckbox.Root
      aria-label={label}
      checked={checked}
      disabled={disabled}
      indeterminate={!!mixed}
      onCheckedChange={(v) => onChange(v)}
      className={cn(
        "hit flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-1 border border-rule-strong bg-paper text-paper data-[checked]:border-ink data-[checked]:bg-ink data-[indeterminate]:border-ink data-[indeterminate]:bg-ink data-[disabled]:cursor-default data-[disabled]:opacity-50",
        className,
      )}
    >
      <BaseCheckbox.Indicator keepMounted={false}>{mixed ? <Minus size={14} strokeWidth={2.25} aria-hidden /> : <Check size={14} strokeWidth={2.25} aria-hidden />}</BaseCheckbox.Indicator>
    </BaseCheckbox.Root>
  );
}

const BUTTON = {
  primary: "bg-ink font-medium text-paper",
  quiet: "press text-ink-2",
  outline: "press border border-rule-strong text-ink",
  danger: "press text-fail",
} as const;
const BUTTON_SIZE = { sm: "h-8 px-2.5 text-2", md: "h-9 px-3 text-3" } as const;
type ButtonLook = { variant?: keyof typeof BUTTON; size?: keyof typeof BUTTON_SIZE };

/** A button's look, for a router link or other element that acts as one. */
export const buttonClass = (variant: keyof typeof BUTTON = "outline", size: keyof typeof BUTTON_SIZE = "md") =>
  cn("inline-flex shrink-0 items-center justify-center gap-1.5 rounded-1 disabled:opacity-40", BUTTON[variant], BUTTON_SIZE[size], variant === "primary" && size === "md" && "px-4");

/** A labelled control in a task's header: its icon, a word and a value. */
export const chipClass =
  "press inline-flex h-8 max-w-full min-w-0 shrink-0 items-center gap-1.5 rounded-1 border border-rule px-2 text-2 text-ink-2 aria-pressed:bg-ink-wash aria-pressed:text-ink data-[popup-open]:bg-ink-wash";
/** A chip without a frame, for a bar that has its own, such as the composer's. */
export const quietChipClass = cn(chipClass, "border-transparent hover:bg-ink-wash");

export function Button({ variant, size, className, ...p }: ComponentProps<"button"> & ButtonLook) {
  return <button type="button" className={cn(buttonClass(variant, size), className)} {...p} />;
}

const ICON = { xs: ["size-6", 12], sm: ["size-7", 14], md: ["size-8", 16], lg: ["size-9", 18] } as const;

/** A square icon-only control's look, for a router link or a Base UI part that acts as one. */
export const iconClass = (size: keyof typeof ICON = "md") => cn("press hit inline-flex shrink-0 items-center justify-center rounded-1 text-ink-2 disabled:opacity-40", ICON[size][0]);

/** An icon-only button; `label` names it for screen readers and on hover. */
export function IconButton({ icon: Icon, label, size = "md", className, ...p }: Omit<ComponentProps<"button">, "children"> & { icon: LucideIcon; label: string; size?: keyof typeof ICON }) {
  return (
    <button type="button" aria-label={label} title={label} className={cn(iconClass(size), className)} {...p}>
      <Icon size={ICON[size][1]} strokeWidth={1.75} aria-hidden />
    </button>
  );
}

/** A button that is a link to another site: a new tab that gets no handle on this one. */
export function LinkButton({ variant, size, className, ...p }: ComponentProps<"a"> & ButtonLook) {
  return <a target="_blank" rel="noreferrer" className={cn(buttonClass(variant, size), className)} {...p} />;
}

/** A centered dialog on wide screens, a sheet from the bottom on narrow ones. */
export function Dialog({ open, onOpenChange, title, children }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; children: ReactNode }) {
  const popup = useRef<HTMLDivElement>(null);
  return (
    <BaseDialog.Root open={open} onOpenChange={onOpenChange}>
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className={backdrop} />
        <BaseDialog.Popup
          ref={popup}
          // The first control, except on touch, where a focused field would raise the keyboard over the form.
          initialFocus={() => (matchMedia("(pointer: coarse)").matches ? popup.current : true)}
          className="fixed inset-x-0 bottom-0 z-50 max-h-[90dvh] overflow-y-auto rounded-t-sheet border border-rule-strong bg-raised p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-float transition-[opacity,translate] duration-[var(--dur-sheet)] ease-[var(--ease-drawer)] data-[ending-style]:translate-y-4 data-[ending-style]:opacity-0 data-[starting-style]:translate-y-4 data-[starting-style]:opacity-0 sm:inset-x-auto sm:top-1/2 sm:bottom-auto sm:left-1/2 sm:w-[min(30rem,calc(100vw-2rem))] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2 sm:data-[ending-style]:translate-y-[-48%] sm:data-[starting-style]:translate-y-[-48%]"
        >
          <BaseDialog.Title className="mb-4 pr-8 text-4 font-semibold wrap-anywhere">{title}</BaseDialog.Title>
          {children}
          {/* Last in the page, so opening focuses the content. */}
          <div className="absolute top-4 right-3">
            <BaseDialog.Close aria-label="Close" className={cn(iconClass("md"), "text-ink-3")}>
              <X size={16} strokeWidth={1.75} aria-hidden />
            </BaseDialog.Close>
          </div>
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}

/** A row in a settings list: content on the left, controls on the right. `stack`: on phones the aside takes its own full-width line. */
export function Row({ children, aside, stack, className }: { children: ReactNode; aside?: ReactNode; stack?: boolean; className?: string }) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-rule py-3", className)}>
      <div className="min-w-0 flex-1 basis-60">{children}</div>
      {aside && <div className={cn("flex shrink-0 flex-wrap items-center gap-2", stack && "max-sm:w-full")}>{aside}</div>}
    </div>
  );
}

/** An error from a failed request or check, as one alert line; nothing when there is none. */
export function FormError({ error, className }: { error: unknown; className?: string }) {
  if (!error) return null;
  return (
    <p role="alert" className={cn("text-2 wrap-anywhere text-fail", className)}>
      {errorText(error)}
    </p>
  );
}

/** A failed request's error by the form field it names; one that names none of `fields` is under `form`. */
export function fieldErrors<F extends string>(e: unknown, ...fields: F[]): { [K in F | "form"]?: string } {
  if (!e) return {};
  const at = e instanceof ApiError ? fields.find((f) => f === e.field) : undefined;
  return { [at ?? "form"]: errorText(e) } as { [K in F | "form"]?: string };
}

/** Something to know before going on, in an amber box. */
export function Warning({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p className={cn("mt-2 flex gap-2 rounded-1 bg-signal-wash px-3 py-2 text-2 text-signal-ink", className)}>
      <TriangleAlert size={16} strokeWidth={1.75} aria-hidden className="mt-0.5 shrink-0" />
      <span className="min-w-0 wrap-anywhere">{children}</span>
    </p>
  );
}

/** The end of a form: a note at the left, then Cancel and the submit button. `busy`: the submit button's word while `pending`. */
export function FormActions({
  submit,
  busy = submit,
  pending,
  disabled,
  onCancel,
  note,
}: {
  submit: string;
  busy?: string;
  pending: boolean;
  disabled?: boolean;
  onCancel?: () => void;
  note?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {note && <div className="mr-auto min-w-0 text-2 text-ink-3">{note}</div>}
      <div className="ml-auto flex shrink-0 gap-2">
        {onCancel && (
          <Button variant="quiet" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button variant="primary" type="submit" disabled={pending || disabled}>
          {pending ? busy : submit}
        </Button>
      </div>
    </div>
  );
}

export { errorText };
