// How an MCP connection signs in: headers the user adds, and a client ID when the server's own sign-in needs one.
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { Plus, X } from "lucide-react";
import { oauthCallback, type ConnectionSummary } from "@cortex/shared";
import { api } from "../../lib/api.ts";
import { Command } from "../CopyButton.tsx";
import { Disclosure, FoldButton } from "../Fold.tsx";
import { Button, Field, FormActions, FormError, IconButton, TextInput } from "../Form.tsx";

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

const saved = (c: ConnectionSummary): Header[] => c.headers.map((name) => ({ name, value: "", saved: true }));

/** An MCP server's headers and the user's own OAuth app for it. The fields are always the same; the row above says what the server answered. */
export function SignIn({ c, connect }: { c: ConnectionSummary; connect: (c: ConnectionSummary) => Promise<void> }) {
  const [headers, setHeaders] = useState<Header[]>(saved(c));
  const [clientId, setClientId] = useState(c.clientId ?? "");
  const [secret, setSecret] = useState("");
  const [own, setOwn] = useState(c.status !== "ready" || c.clientId !== null);
  const newHeaders = headers.filter((h) => h.saved).length !== c.headers.length || headers.some((h) => !h.saved || h.value);
  const newClient = clientId.trim() !== (c.clientId ?? "") || !!secret;
  const submit = useMutation({
    mutationFn: async () => {
      const next = await api.editConnection(c.id, {
        ...(newHeaders ? { headers: headersOf(headers) } : {}),
        ...(newClient ? { clientId, ...(secret ? { clientSecret: secret } : {}) } : {}),
      });
      setHeaders(saved(next));
      setSecret("");
      await connect(next);
    },
  });
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        submit.mutate();
      }}
    >
      <HeaderFields value={headers} onChange={setHeaders} />
      <div>
        <FoldButton open={own} onToggle={() => setOwn(!own)} controls={`oauth-${c.id}`} className="ml-0">
          Your own OAuth app
        </FoldButton>
        <Disclosure open={own} id={`oauth-${c.id}`}>
          <div className="grid gap-4 pt-2">
            <p className="text-2 text-ink-2">Only for servers that ask for a client ID, such as GitHub's. Create the app there with this callback URL.</p>
            <Command label="Copy callback URL">{oauthCallback(location.origin, c.id)}</Command>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Client ID">{(id) => <TextInput id={id} value={clientId} onChange={(e) => setClientId(e.target.value)} mono autoComplete="off" spellCheck={false} />}</Field>
              <Field label="Client secret" hint={c.clientId ? "Empty keeps the saved one." : "Only if the app has one."}>
                {(id, d) => <TextInput id={id} aria-describedby={d} type="password" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="off" spellCheck={false} />}
              </Field>
            </div>
          </div>
        </Disclosure>
      </div>
      <FormError error={submit.error} />
      {(newHeaders || newClient) && <FormActions submit="Save and connect" busy="Connecting" pending={submit.isPending} />}
    </form>
  );
}
