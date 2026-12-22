// How an MCP connection signs in: headers the user adds, and a client ID when the server's own sign-in needs one.
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { Plus, X } from "lucide-react";
import { oauthCallback, type ConnectionSummary } from "@cortex/shared";
import { api } from "../../lib/api.ts";
import { Command } from "../CopyButton.tsx";
import { Button, Field, FormActions, IconButton, TextInput, FormError } from "../Form.tsx";

/** `saved`: core holds its value, so an empty one keeps it. */
export type Header = { name: string; value: string; saved?: boolean };
export const headersOf = (all: Header[]) => Object.fromEntries(all.filter((h) => h.name.trim() || h.value).map((h) => [h.name, h.value]));

export function HeaderFields({ value, onChange }: { value: Header[]; onChange: (v: Header[]) => void }) {
  const set = (i: number, next: Partial<Header>) => onChange(value.map((h, n) => (n === i ? { ...h, ...next } : h)));
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-1.5 text-2 font-medium text-ink">Custom headers</legend>
      {value.map((h, i) => (
        <div key={i} className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <TextInput aria-label="Header name" value={h.name} readOnly={h.saved} onChange={(e) => set(i, { name: e.target.value })} mono placeholder="Authorization" autoComplete="off" />
          </div>
          <div className="min-w-0 flex-1">
            <TextInput
              aria-label={`Value of ${h.name || "the header"}`}
              type="password"
              value={h.value}
              onChange={(e) => set(i, { value: e.target.value })}
              autoComplete="off"
              spellCheck={false}
              placeholder={h.saved ? "Unchanged" : "Bearer …"}
            />
          </div>
          <IconButton icon={X} label={`Remove ${h.name || "the header"}`} onClick={() => onChange(value.filter((_, n) => n !== i))} />
        </div>
      ))}
      <Button size="sm" className="justify-self-start" onClick={() => onChange([...value, { name: "", value: "" }])}>
        <Plus size={14} strokeWidth={1.75} aria-hidden /> Add header
      </Button>
    </fieldset>
  );
}

/** A saved connection's sign-in, changed without removing it. `needsClient`: its server asked for a client ID. */
export function SignIn({ c, onSaved, needsClient = false }: { c: ConnectionSummary; onSaved: (next: ConnectionSummary) => void; needsClient?: boolean }) {
  const client = needsClient || c.clientId !== null;
  const [headers, setHeaders] = useState<Header[]>(c.headers.map((name) => ({ name, value: "", saved: true })));
  const [clientId, setClientId] = useState(c.clientId ?? "");
  const [secret, setSecret] = useState("");
  const newHeaders = headers.length !== c.headers.length || headers.some((h) => !h.saved || h.value);
  const newClient = client && (clientId.trim() !== (c.clientId ?? "") || !!secret);
  const submit = useMutation({
    mutationFn: async () => {
      const next = await api.editConnection(c.id, {
        ...(newHeaders ? { headers: Object.fromEntries(Object.entries(headersOf(headers)).map(([k, v]) => [k, v || null])) } : {}),
        ...(newClient ? { clientId, ...(secret ? { clientSecret: secret } : {}) } : {}),
      });
      onSaved(next);
      setHeaders(next.headers.map((name) => ({ name, value: "", saved: true })));
      setSecret("");
    },
  });
  const changed = newHeaders || newClient;
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (changed) submit.mutate();
      }}
    >
      {client && (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Client ID" hint="Of an OAuth app you create at the provider. GitHub: github.com/settings/developers.">
              {(id, d) => <TextInput id={id} aria-describedby={d} value={clientId} onChange={(e) => setClientId(e.target.value)} mono />}
            </Field>
            <Field label="Client secret" hint="Optional. Empty keeps the saved one for this client ID.">
              {(id, d) => <TextInput id={id} aria-describedby={d} type="password" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="off" spellCheck={false} />}
            </Field>
          </div>
          <div className="min-w-0">
            <p className="mb-1.5 text-2 text-ink-2">Callback URL for that app</p>
            <Command label="Copy callback URL">{oauthCallback(location.origin, c.id)}</Command>
          </div>
        </>
      )}
      <HeaderFields value={headers} onChange={setHeaders} />
      <FormError error={submit.error} />
      {changed && <FormActions submit="Save" busy="Saving" pending={submit.isPending} />}
    </form>
  );
}
