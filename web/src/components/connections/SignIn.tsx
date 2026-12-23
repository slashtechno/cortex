// How an MCP connection signs in: headers the user adds, and a client ID when the server's own sign-in needs one.
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { Plus, X } from "lucide-react";
import { oauthCallback, type ConnectionSummary } from "@cortex/shared";
import { api } from "../../lib/api.ts";
import { Command } from "../CopyButton.tsx";
import { Button, Field, FormActions, FormError, IconButton, TextInput } from "../Form.tsx";

/** `saved`: core holds its value, so an empty one keeps it. */
export type Header = { name: string; value: string; saved?: boolean };
export const headersOf = (all: Header[]) => Object.fromEntries(all.filter((h) => h.saved || h.value).map((h) => [h.name, h.value]));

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

const saved = (c: ConnectionSummary): Header[] => c.headers.map((name) => ({ name, value: "", saved: true }));

/** What an MCP server still needs from the user, or what they gave it. Saving goes on to the sign-in when that is next. */
export function SignIn({ c, onSaved, signIn }: { c: ConnectionSummary; onSaved: (next: ConnectionSummary) => void; signIn: (c: ConnectionSummary) => Promise<void> }) {
  const needsClient = c.status === "needs_client";
  const needsHeader = c.status === "needs_header";
  const [headers, setHeaders] = useState<Header[]>(needsHeader && !c.headers.length ? [{ name: "Authorization", value: "" }] : saved(c));
  const [clientId, setClientId] = useState(c.clientId ?? "");
  const [secret, setSecret] = useState("");
  const newHeaders = headers.filter((h) => h.saved).length !== c.headers.length || headers.some((h) => h.value);
  const newClient = clientId.trim() !== (c.clientId ?? "") || !!secret;
  const submit = useMutation({
    mutationFn: async () => {
      const next = await api.editConnection(c.id, {
        ...(newHeaders ? { headers: Object.fromEntries(Object.entries(headersOf(headers)).map(([k, v]) => [k, v || null])) } : {}),
        ...(newClient ? { clientId, ...(secret ? { clientSecret: secret } : {}) } : {}),
      });
      if (next.status === "needs_auth") await signIn(next);
      else onSaved(next);
      setHeaders(saved(next));
      setSecret("");
    },
  });
  const changed = newHeaders || newClient;
  const client = (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Client ID">{(id) => <TextInput id={id} value={clientId} onChange={(e) => setClientId(e.target.value)} mono autoComplete="off" spellCheck={false} />}</Field>
      <Field label="Client secret" hint={c.clientId ? "Empty keeps the saved one." : "Only if the app has one."}>
        {(id, d) => <TextInput id={id} aria-describedby={d} type="password" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="off" spellCheck={false} />}
      </Field>
    </div>
  );
  const callback = <Command label="Copy callback URL">{oauthCallback(location.origin, c.id)}</Command>;
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (changed) submit.mutate();
      }}
    >
      {needsClient ? (
        <ol className="grid list-decimal gap-4 pl-5 text-3 text-ink marker:text-ink-3">
          <li>
            <p className="mb-2">Create an OAuth app at the provider with this callback URL.</p>
            {callback}
          </li>
          <li>
            <p className="mb-2">Enter what it gives you.</p>
            {client}
          </li>
        </ol>
      ) : (
        c.clientId !== null && (
          <>
            {client}
            <div className="min-w-0">
              <p className="mb-1.5 text-2 text-ink-2">Callback URL for that app</p>
              {callback}
            </div>
          </>
        )
      )}
      {needsHeader && !c.headers.length && <p className="text-3 text-ink">This server has no sign-in. Add the header it expects, usually a key.</p>}
      {(!needsClient || c.headers.length > 0) && <HeaderFields value={headers} onChange={setHeaders} />}
      <FormError error={submit.error} />
      {(changed || needsClient || needsHeader) && <FormActions submit={newClient || needsClient ? "Save and sign in" : "Save"} busy="Saving" pending={submit.isPending} disabled={!changed} />}
    </form>
  );
}
