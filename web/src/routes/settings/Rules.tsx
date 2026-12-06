// Settings, Rules: what Auto mode does with a tool or command before anything else. Deny also holds in Strict.
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import type { RuleVerdict } from "@cortex/shared";
import { api } from "../../lib/api.ts";
import { Button, Field, Row, Select, TextInput, errorText } from "../../components/Form.tsx";
import { Empty, SectionTitle } from "../../components/Page.tsx";

const VERDICT: Record<RuleVerdict, string> = { allow: "Allow", ask: "Ask", deny: "Deny" };
const VERDICT_CLASS: Record<RuleVerdict, string> = { allow: "text-ok", ask: "text-signal-ink", deny: "text-fail" };

export function Rules() {
  const qc = useQueryClient();
  const rules = useQuery({ queryKey: ["rules"], queryFn: api.rules });
  const [verdict, setVerdict] = useState<RuleVerdict>("allow");
  const [tool, setTool] = useState("bash");
  const [pattern, setPattern] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);

  async function add() {
    setError(null);
    try {
      await api.addRule({ tool: tool.trim(), pattern: pattern.trim() || null, verdict });
      setPattern("");
      await qc.invalidateQueries({ queryKey: ["rules"] });
    } catch (e) {
      setError(errorText(e));
    }
  }

  return (
    <>
      <SectionTitle>rules</SectionTitle>
      <p className="mb-3 text-2 text-ink-3">
        Checked first in Auto mode: deny, then ask, then allow. A pattern matches a command with <code className="font-mono">*</code> for anything; an allow rule covers a chained command only when
        every other part only reads. Deny rules also apply in Strict.
      </p>
      <form
        className="grid gap-3 rounded-2 border border-rule p-3 sm:grid-cols-[7rem_10rem_minmax(0,1fr)_auto] sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <Field label="Verdict">
          {(id) => (
            <Select
              id={id}
              value={verdict}
              onChange={(v) => setVerdict(v as RuleVerdict)}
              groups={[{ label: "", options: (Object.keys(VERDICT) as RuleVerdict[]).map((v) => ({ value: v, label: VERDICT[v] })) }]}
            />
          )}
        </Field>
        <Field label="Tool">
          {(id) => <TextInput id={id} value={tool} onChange={(e) => setTool(e.target.value)} className="font-mono text-2" spellCheck={false} placeholder="bash or mcp__notes__*" />}
        </Field>
        <Field label="Command pattern">
          {(id) => <TextInput id={id} value={pattern} onChange={(e) => setPattern(e.target.value)} className="font-mono text-2" spellCheck={false} placeholder="bun test* (any command when empty)" />}
        </Field>
        <Button variant="primary" type="submit" disabled={!tool.trim()}>
          Add rule
        </Button>
        {error && (
          <p role="alert" className="text-2 text-fail sm:col-span-4">
            {error}
          </p>
        )}
      </form>
      <div className="mt-4">
        {rules.error && (
          <p role="alert" className="text-2 text-fail">
            {rules.error.message}
          </p>
        )}
        {rules.data?.length === 0 && (
          <Empty title="No rules" detail="Without rules, Auto runs read-only commands and file changes, asks before connection tools that send or delete, and sends the rest for review." />
        )}
        {rowError && (
          <p role="alert" className="text-2 text-fail">
            {rowError}
          </p>
        )}
        {rules.data?.map((r) => (
          <Row
            key={r.id}
            aside={
              <Button
                variant="danger"
                aria-label={`Delete rule ${r.verdict} ${r.tool} ${r.pattern ?? ""}`}
                onClick={async () => {
                  setRowError(null);
                  try {
                    await api.deleteRule(r.id);
                    await qc.invalidateQueries({ queryKey: ["rules"] });
                  } catch (e) {
                    setRowError(errorText(e));
                  }
                }}
              >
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
