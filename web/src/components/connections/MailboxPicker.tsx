// Which mail folders a connection may use: a switch per folder, or Everything, which stands for them all.
import { TriangleAlert } from "lucide-react";
import { EVERY_MAILBOX, type MailboxInfo } from "@cortex/shared";
import { isEverything, pickable } from "../../lib/mail.ts";
import { Switch } from "../Form.tsx";

export function MailboxPicker({ all, value, onChange, hint, disabled }: { all: MailboxInfo[]; value: string[]; onChange: (next: string[]) => void; hint: string; disabled?: boolean }) {
  const everything = isEverything(value);
  // A chosen folder the account no longer has stays listed, so it can be switched off.
  const paths = [...new Set([...pickable(all).map((m) => m.path), ...value.filter((v) => v !== EVERY_MAILBOX)])];
  const row = "flex min-h-9 items-center gap-2.5 text-3 text-ink-2";
  return (
    <fieldset className="grid gap-1" disabled={disabled}>
      <legend className="text-2 font-medium text-ink">Folders Cortex can read</legend>
      <p className="text-2 text-ink-3">{hint}</p>
      <div className="mt-1 max-h-56 overflow-y-auto rounded-1 border border-rule px-3 py-1">
        {paths.map((p) => (
          // biome-ignore lint/a11y/noLabelWithoutControl: Switch renders its control inside the label
          <label key={p} className={row}>
            <Switch label={p} checked={everything || value.includes(p)} disabled={everything || !!disabled} onChange={(on) => onChange(on ? [...value, p] : value.filter((v) => v !== p))} />
            <span className="min-w-0 truncate font-mono text-2">{p}</span>
          </label>
        ))}
        {/* biome-ignore lint/a11y/noLabelWithoutControl: Switch renders its control inside the label */}
        <label className={`${row} border-t border-rule`}>
          <Switch label="Everything" checked={everything} disabled={!!disabled} onChange={(on) => onChange(on ? [EVERY_MAILBOX] : [])} />
          <span>Everything</span>
        </label>
      </div>
      {everything && (
        <p className="flex items-center gap-1.5 text-2 text-signal-ink">
          <TriangleAlert size={14} strokeWidth={1.75} aria-hidden className="shrink-0" /> Cortex can read, move and flag every message in this account.
        </p>
      )}
    </fieldset>
  );
}
