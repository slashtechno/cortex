// How an MCP connection signs in: the fields, shared by the add form and by a saved connection's row, where they change in place.
import { useState } from "react";
import type { ConnectionAuth, ConnectionSummary } from "@cortex/shared";
import { api } from "../../lib/api.ts";
import { Button, Field, Select, TextInput, errorText } from "../Form.tsx";

export type SignInValue = { auth: ConnectionAuth; header: string; token: string };

const OPTIONS = [
  { value: "oauth", label: "OAuth", detail: "Sign in after saving" },
  { value: "token", label: "Token", detail: "API key or personal token" },
  { value: "none", label: "None", detail: "A public server" },
];

/** `saved`: a token is already stored, so an empty field keeps it. */
export function SignInFields({ value, onChange, saved = false }: { value: SignInValue; onChange: (v: SignInValue) => void; saved?: boolean }) {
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
    </>
  );
}

/** A saved connection's sign-in, changed without removing it. */
export function SignIn({ c, onSaved }: { c: ConnectionSummary; onSaved: (next: ConnectionSummary) => void }) {
  const initial: SignInValue = { auth: c.auth, header: c.header ?? "Authorization", token: "" };
  const [value, setValue] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasToken = c.auth === "token" && c.hasCredentials;
  const changed = value.auth !== initial.auth || (value.auth === "token" && (value.header !== initial.header || !!value.token));
  return (
    <form
      className="grid gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          const next = await api.editConnection(c.id, { auth: value.auth, ...(value.auth === "token" ? { header: value.header, ...(value.token ? { token: value.token } : {}) } : {}) });
          onSaved(next);
          setValue({ auth: next.auth, header: next.header ?? "Authorization", token: "" });
        } catch (x) {
          setError(errorText(x));
        } finally {
          setBusy(false);
        }
      }}
    >
      <SignInFields value={value} onChange={setValue} saved={hasToken} />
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
