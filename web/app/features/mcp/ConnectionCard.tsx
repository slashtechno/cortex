import { ChevronDown, ChevronRight } from "lucide-react";
import { Button } from "../../components/ui/button.tsx";
import { Pill } from "../../components/Pill.tsx";
import { SettingSwitch } from "../../components/SettingSwitch.tsx";
import { SectionLabel } from "../../components/SectionLabel.tsx";
import { AuthCell } from "./AuthCell.tsx";
import { DeferControl, deferHint } from "./DeferControl.tsx";
import { McpToolsPanel } from "./McpToolsPanel.tsx";
import { PolicyControl, POLICY_HINT, SERVICE_DEFAULT_HINT } from "../shared/policy.tsx";
import type { McpServerCtx, McpServerEntry } from "./types.ts";

/** One connected service: its sign-in, the policy for its tools, and a list of those tools. */
export function ConnectionCard({ server: s, ctx }: { server: McpServerEntry; ctx: McpServerCtx }) {
  const open = ctx.expandedTools.has(s.id);
  const tools = ctx.toolLists[s.id];
  const test = ctx.testResults[s.id];

  return (
    <article className="grid gap-4 rounded-xl border bg-card p-4">
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="grid min-w-0 gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-mono text-sm font-semibold break-all">{s.id}</h2>
            {s.builtin && <Pill>Built in</Pill>}
            <Pill dot={s.enabled ? "bg-success" : "bg-muted-foreground/50"}>{s.enabled ? "On" : "Off"}</Pill>
          </div>
          {s.description && <p className="text-sm text-muted-foreground">{s.description}</p>}
          <p className="text-xs break-all text-muted-foreground">{s.url}</p>
        </div>
        <SettingSwitch compact label="On" checked={s.enabled} onChange={() => ctx.actions.toggleEnabled(s)} />
      </header>

      <section className="grid gap-2">
        <SectionLabel>Sign-in</SectionLabel>
        <AuthCell server={s} ctx={ctx} />
      </section>

      <section className="grid gap-2">
        <SectionLabel>Policy for its tools</SectionLabel>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <PolicyControl
            label={`Policy for ${s.id}`}
            value={s.defaultPolicy ?? null}
            defaultHint={SERVICE_DEFAULT_HINT}
            onChange={(p) => ctx.actions.setDefaultPolicy(s, p)}
          />
          <p className="min-w-0 flex-1 basis-56 text-xs text-muted-foreground">
            {s.defaultPolicy ? POLICY_HINT[s.defaultPolicy] : SERVICE_DEFAULT_HINT}
          </p>
        </div>
      </section>

      <section className="grid gap-2">
        <SectionLabel>Search for its tools</SectionLabel>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <DeferControl label={`Search for the tools of ${s.id}`} value={s.deferTools ?? null} onChange={(d) => ctx.actions.setDeferTools(s, d)} />
          <p className="min-w-0 flex-1 basis-56 text-xs text-muted-foreground">{deferHint(s.deferTools ?? null, Array.isArray(tools) ? tools.length : undefined)}</p>
        </div>
      </section>

      <footer className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button size="sm" variant="outline" onClick={() => ctx.onToggleToolsPanel(s.id)} aria-expanded={open}>
          {open ? <ChevronDown /> : <ChevronRight />}
          Tools{Array.isArray(tools) ? ` (${tools.length})` : ""}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => ctx.actions.test(s.id)}>
          Test connection
        </Button>
        {test && <span className="min-w-0 text-xs text-muted-foreground">{test}</span>}
        {!s.builtin && (
          <Button size="sm" variant="outline-destructive" className="ml-auto" onClick={() => ctx.onRemove(s.id)}>
            Remove
          </Button>
        )}
      </footer>

      {open && (
        <McpToolsPanel
          state={tools}
          onSetPolicy={(toolName, policy) => ctx.onSetToolPolicy(s.id, toolName, policy)}
          onSetAll={(policy) => ctx.onSetAllToolPolicies(s.id, policy)}
        />
      )}
    </article>
  );
}
