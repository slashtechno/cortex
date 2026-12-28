// Settings, Permissions: what Auto mode does with a tool or command before anything else. Deny also holds in Strict.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { ruleTakesPattern, toolNameOf, type Rule, type RuleVerdict } from "@cortex/shared";
import { api } from "../../lib/api.ts";
import { useConnections } from "../../lib/ownership.ts";
import { Button, Dialog, Field, fieldErrors, FormActions, IconButton, Row, Select, TextInput, FormError } from "../../components/Form.tsx";
import { Words } from "../../components/CopyButton.tsx";
import { Confirm } from "../../components/Confirm.tsx";
import { Empty, LoadState, SectionTitle } from "../../components/Page.tsx";
import { useToast } from "../../components/Toaster.tsx";

const VERDICT: Record<RuleVerdict, string> = { allow: "Allow", ask: "Ask", deny: "Deny" };
const VERDICT_DETAIL: Record<RuleVerdict, string | undefined> = { allow: undefined, ask: undefined, deny: "Also in Strict" };
const VERDICT_CLASS: Record<RuleVerdict, string> = { allow: "text-ok", ask: "text-signal-ink", deny: "text-fail" };

function RuleForm({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const qc = useQueryClient();
  const [verdict, setVerdict] = useState<RuleVerdict>("allow");
  const [tool, setTool] = useState("");
  const [pattern, setPattern] = useState("");
  const takesPattern = ruleTakesPattern(tool);
  const connections = useConnections();
  const add = useMutation({
    mutationFn: async () => {
      await api.addRule({ tool: tool.trim(), pattern: (takesPattern && pattern.trim()) || null, verdict });
      await qc.invalidateQueries({ queryKey: ["rules"] });
      onDone();
    },
  });
  const errors = fieldErrors(add.error, "tool", "pattern");
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        add.mutate();
      }}
    >
      <Field label="Verdict">
        {(id) => (
          <Select
            id={id}
            value={verdict}
            onChange={(v) => setVerdict(v as RuleVerdict)}
            options={(Object.keys(VERDICT) as RuleVerdict[]).map((v) => ({ value: v, label: VERDICT[v], detail: VERDICT_DETAIL[v] }))}
          />
        )}
      </Field>
      <Field
        label="Tool"
        error={errors.tool}
        hint={verdict === "allow" ? "* matches anything: sending mail, forgetting memories and changing schedules too." : "* matches anything. File and web reads and searches always run."}
      >
        {(id, d) => (
          <>
            <TextInput id={id} aria-describedby={d} invalid={!!errors.tool} value={tool} onChange={(e) => setTool(e.target.value)} mono placeholder="Choose or type a name" list={`${id}-tools`} />
            <datalist id={`${id}-tools`}>
              <option value="bash" label="Commands" />
              {connections.data
                ?.filter((c) => c.tools.length)
                .flatMap((c) => [
                  <option key={c.id} value={`${toolNameOf(c.slug, "")}*`} label={`Every tool of ${c.name}`} />,
                  ...c.tools.map((t) => <option key={`${c.id} ${t.name}`} value={t.toolName} label={`${t.name} in ${c.name}`} />),
                ])}
            </datalist>
          </>
        )}
      </Field>
      {takesPattern && (
        <Field label="Command pattern" error={errors.pattern} hint={verdict === "allow" ? "* matches anything. Empty: any call." : "Matches the command's text; a script can get around it."}>
          {(id, d) => <TextInput id={id} aria-describedby={d} invalid={!!errors.pattern} value={pattern} onChange={(e) => setPattern(e.target.value)} mono placeholder="bun test*" />}
        </Field>
      )}
      <FormError error={errors.form} />
      <FormActions submit="Add rule" busy="Adding" pending={add.isPending} disabled={!tool.trim()} onCancel={onCancel} />
    </form>
  );
}

function RuleRow({ r }: { r: Rule }) {
  const qc = useQueryClient();
  const [removing, setRemoving] = useState(false);
  const call = r.pattern ?? "any call";
  return (
    <Row aside={<IconButton icon={Trash2} label={`Delete rule ${r.verdict} ${r.tool} ${call}`} className="text-fail" onClick={() => setRemoving(true)} />}>
      <p className="font-mono text-2 break-words text-ink-2">
        <span className={VERDICT_CLASS[r.verdict]}>{r.verdict}</span> <span className="text-ink">{r.tool}</span>{" "}
        <span className={r.pattern ? undefined : "text-ink-3"}>{r.pattern ? <Words>{r.pattern}</Words> : call}</span>
      </p>
      <Confirm
        open={removing}
        onOpenChange={setRemoving}
        title="Delete rule"
        path={`${r.verdict} ${r.tool} ${call}`}
        detail="Matching calls go back to the task's mode."
        action="Delete"
        onConfirm={async () => {
          await api.deleteRule(r.id);
          await qc.invalidateQueries({ queryKey: ["rules"] });
        }}
      />
    </Row>
  );
}

export function Rules() {
  const toast = useToast();
  const rules = useQuery({ queryKey: ["rules"], queryFn: api.rules });
  const [adding, setAdding] = useState(false);
  return (
    <>
      <SectionTitle
        aside={
          <Button size="sm" onClick={() => setAdding(true)}>
            <Plus size={14} strokeWidth={1.75} aria-hidden /> Add rule
          </Button>
        }
      >
        Rules
      </SectionTitle>
      <p className="mb-2 text-2 text-ink-3">Override Auto for matching calls.</p>
      <LoadState of={rules} />
      {rules.data?.length === 0 && <Empty title="No rules" detail="Auto uses its defaults." />}
      {rules.data?.map((r) => (
        <RuleRow key={r.id} r={r} />
      ))}
      <Dialog open={adding} onOpenChange={setAdding} title="Add a rule">
        <RuleForm onDone={() => (setAdding(false), toast.add({ title: "Rule added" }))} onCancel={() => setAdding(false)} />
      </Dialog>
    </>
  );
}
