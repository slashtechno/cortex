// How an MCP connection signs in: the fields, shared by the add form and by a saved connection's row, where they change in place.
import { useState } from "react";
import type { ConnectionAuth, ConnectionSummary } from "@cortex/shared";
import { api } from "../../lib/api.ts";
import { Button, Field, Select, TextInput, errorText } from "../Form.tsx";

export type SignInValue = { auth: ConnectionAuth; header: string; token: string; clientId: string; clientSecret: string };

const OPTIONS = [
  { value: "oauth", label: "OAuth", detail: "Sign in after saving" },
  { value: "token", label: "Token", detail: "API key or personal token" },
  { value: "none", label: "None", detail: "A public server" },
];

/** `saved`: a token is already stored, so an empty field keeps it. `client`: the server does not register apps itself, so OAuth needs a client ID. */
export function SignInFields({ value, onChange, saved = false, client = false }: { value: SignInValue; onChange: (v: SignInValue) => void; saved?: boolean; client?: boolean }) {
  return (
    <>
      <Field label="Sign-in">{(id) => <Select id={id} value={value.auth} onChange={(v) => onChange({ ...value, auth: v as ConnectionAuth })} groups={[{ label: "", options: OPTIONS }]} />}</Field>
      {value.auth === "token" && (
        <div className="grid gap-4 sm:grid-cols-[10rem_minmax(0,1fr)]">
          <Field label="Header">
            {(id) => <TextInput id={id} value={value.header} onChange={(e) => onChange({ ...value, header: e.target.value })} className="font-mono text-2" spellCheck={false} />}
          </Field>
          <Field label="Token" hint={value.header.toLowerCase() === "authorization" ? "Sent as Bearer <token>." : undefined}>
            {(id, d) => (
              <TextInput
                id={id}
                aria-describedby={d}
                type="password"
                value={value.token}
                onChange={(e) => onChange({ ...value, token: e.target.value })}
                autoComplete="off"
                spellCheck={false}
                placeholder={saved ? "Unchanged" : ""}
              />
            )}
          </Field>
        </div>
      )}
      {value.auth === "oauth" && client && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Client ID" hint={`GitHub: an OAuth app with callback ${window.location.origin}/api/connections/`}>
            {(id, d) => (
              <TextInput
                id={id}
                aria-describedby={d}
                value={value.clientId}
                onChange={(e) => onChange({ ...value, clientId: e.target.value })}
                className="font-mono text-2"
                spellCheck={false}
                autoComplete="off"
              />
            )}
          </Field>
          <Field label="Client secret" hint="Optional. Empty keeps a saved one.">
            {(id, d) => (
              <TextInput
                id={id}
                aria-describedby={d}
                type="password"
                value={value.clientSecret}
                onChange={(e) => onChange({ ...value, clientSecret: e.target.value })}
                autoComplete="off"
                spellCheck={false}
              />
            )}
          </Field>
        </div>
      )}
    </>
  );
}

/** A saved connection's sign-in, changed without removing it. `needsClient`: its server asked for a client ID. */
export function SignIn({ c, onSaved, needsClient = false }: { c: ConnectionSummary; onSaved: (next: ConnectionSummary) => void; needsClient?: boolean }) {
  const initial: SignInValue = { auth: c.auth, header: c.header ?? "Authorization", token: "", clientId: c.clientId ?? "", clientSecret: "" };
  const client = needsClient || c.clientId !== null;
  const [value, setValue] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasToken = c.auth === "token" && c.hasCredentials;
  const changed =
    value.auth !== initial.auth ||
    (value.auth === "token" && (value.header !== initial.header || !!value.token)) ||
    (value.auth === "oauth" && client && (value.clientId.trim() !== initial.clientId || !!value.clientSecret));
  return (
    <form
      className="grid gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          const next = await api.editConnection(c.id, {
            auth: value.auth,
            ...(value.auth === "token" ? { header: value.header, ...(value.token ? { token: value.token } : {}) } : {}),
            ...(value.auth === "oauth" && client ? { clientId: value.clientId, ...(value.clientSecret ? { clientSecret: value.clientSecret } : {}) } : {}),
          });
          onSaved(next);
          setValue({ auth: next.auth, header: next.header ?? "Authorization", token: "", clientId: next.clientId ?? "", clientSecret: "" });
        } catch (x) {
          setError(errorText(x));
        } finally {
          setBusy(false);
        }
      }}
    >
      <SignInFields value={value} onChange={setValue} saved={hasToken} client={client} />
      {error && (
        <p role="alert" className="text-2 text-fail">
          {error}
        </p>
      )}
      {changed && (
        <div>
          <Button variant="primary" type="submit" disabled={busy || (value.auth === "token" && !value.token && !hasToken)}>
            {busy ? "Saving" : "Save sign-in"}
          </Button>
        </div>
      )}
    </form>
  );
}
