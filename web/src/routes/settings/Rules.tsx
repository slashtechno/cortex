// Settings, Rules: what Auto mode does with a tool or command before anything else. Deny also holds in Strict.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import type { RuleVerdict } from "@cortex/shared";
import { api } from "../../lib/api.ts";
import { Button, Field, Row, Select, TextInput, FormError } from "../../components/Form.tsx";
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
  const add = useMutation({
    mutationFn: async () => {
      await api.addRule({ tool: tool.trim(), pattern: pattern.trim() || null, verdict });
      setPattern("");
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
      <SectionTitle>Rules</SectionTitle>
      <p className="mb-3 text-2 text-ink-3">
        Override Auto for matching calls. <code className="font-mono">*</code> matches anything.
      </p>
      <form
        className="grid gap-3 rounded-2 border border-rule p-3 sm:grid-cols-[7rem_10rem_minmax(0,1fr)_auto] sm:items-end"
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
        <Field label="Tool">
          {(id) => <TextInput id={id} value={tool} onChange={(e) => setTool(e.target.value)} className="font-mono text-2" spellCheck={false} placeholder="bash or mcp__notes__*" />}
        </Field>
        <Field label="Command pattern">
          {(id) => <TextInput id={id} value={pattern} onChange={(e) => setPattern(e.target.value)} className="font-mono text-2" spellCheck={false} placeholder="bun test* (empty: any)" />}
        </Field>
        <Button variant="primary" type="submit" disabled={!tool.trim()}>
          Add rule
        </Button>
        <FormError error={add.error} className="sm:col-span-4" />
      </form>
      <div className="mt-4">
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
