// Settings, Rules: what Auto mode does with a tool or command before anything else. Deny also holds in Strict.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { ruleTakesPattern, type RuleVerdict } from "@cortex/shared";
import { api } from "../../lib/api.ts";
import { Button, Dialog, Field, Row, Select, TextInput, FormError } from "../../components/Form.tsx";
import { Empty, SectionTitle } from "../../components/Page.tsx";

const VERDICT: Record<RuleVerdict, string> = { allow: "Allow", ask: "Ask", deny: "Deny" };
const VERDICT_DETAIL: Record<RuleVerdict, string | undefined> = { allow: undefined, ask: undefined, deny: "Also in Strict" };
const VERDICT_CLASS: Record<RuleVerdict, string> = { allow: "text-ok", ask: "text-signal-ink", deny: "text-fail" };

export function Rules() {
  const qc = useQueryClient();
  const rules = useQuery({ queryKey: ["rules"], queryFn: api.rules });
  const [verdict, setVerdict] = useState<RuleVerdict>("allow");
  const [tool, setTool] = useState("bash");
  const [pattern, setPattern] = useState("");
  const [adding, setAdding] = useState(false);
  const takesPattern = ruleTakesPattern(tool);
  const add = useMutation({
    mutationFn: async () => {
      await api.addRule({ tool: tool.trim(), pattern: (takesPattern && pattern.trim()) || null, verdict });
      setPattern("");
      setAdding(false);
      await qc.invalidateQueries({ queryKey: ["rules"] });
    },
  });
  const remove = useMutation({
    mutationFn: async (id: string) => {
      await api.deleteRule(id);
      await qc.invalidateQueries({ queryKey: ["rules"] });
    },
  });

  return (
    <>
      <SectionTitle
        aside={
          <Button onClick={() => setAdding(true)}>
            <Plus size={14} strokeWidth={1.75} aria-hidden /> Add rule
          </Button>
        }
      >
        Rules
      </SectionTitle>
      <p className="mb-2 text-2 text-ink-3">Override Auto for matching calls.</p>
      <Dialog open={adding} onOpenChange={setAdding} title="Add a rule">
        <form
          className="grid gap-3"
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
          <Field label="Tool" hint="File and web reads, searches and agent always run.">
            {(id, d) => (
              <TextInput id={id} aria-describedby={d} value={tool} onChange={(e) => setTool(e.target.value)} className="font-mono text-2" spellCheck={false} placeholder="bash or mcp__notes__*" />
            )}
          </Field>
          {takesPattern && (
            <Field label="Command pattern" hint="* matches anything. Empty: any call.">
              {(id, d) => (
                <TextInput id={id} aria-describedby={d} value={pattern} onChange={(e) => setPattern(e.target.value)} className="font-mono text-2" spellCheck={false} placeholder="bun test*" />
              )}
            </Field>
          )}
          <FormError error={add.error} />
          <div>
            <Button variant="primary" type="submit" disabled={!tool.trim() || add.isPending}>
              Add rule
            </Button>
          </div>
        </form>
      </Dialog>
      <div>
        <FormError error={rules.error} />
        {rules.data?.length === 0 && <Empty title="No rules" detail="Auto uses its defaults." />}
        <FormError error={remove.error} />
        {rules.data?.map((r) => (
          <Row
            key={r.id}
            aside={
              <Button variant="danger" aria-label={`Delete rule ${r.verdict} ${r.tool} ${r.pattern ?? ""}`} onClick={() => remove.mutate(r.id)}>
                <Trash2 size={14} strokeWidth={1.75} aria-hidden />
              </Button>
            }
          >
            <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 font-mono text-2">
              <span className={VERDICT_CLASS[r.verdict]}>{r.verdict}</span>
              <span className="text-ink">{r.tool}</span>
              {r.pattern ? <span className="min-w-0 break-all text-ink-2">{r.pattern}</span> : <span className="text-ink-3">any call</span>}
            </p>
          </Row>
        ))}
      </div>
    </>
  );
}
