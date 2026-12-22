// Adding an MCP server: its URL and how it signs in.
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { TOKEN_HEADER, type ConnectionSummary } from "@cortex/shared";
import { api } from "../../lib/api.ts";
import { Button, Field, fieldErrors, FormActions, TextInput, FormError } from "../Form.tsx";
import { LocalSwitch, hostOf } from "./LocalSwitch.tsx";
import { SignInFields, type SignInValue } from "./SignIn.tsx";

// Hosted servers that sign in with OAuth; a tap fills the name and address.
const PRESETS = [
  { name: "notion", label: "Notion", url: "https://mcp.notion.com/mcp" },
  { name: "linear", label: "Linear", url: "https://mcp.linear.app/mcp" },
];

export function McpForm({ onDone, onCancel }: { onDone: (c: ConnectionSummary) => void; onCancel: () => void }) {
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [signIn, setSignIn] = useState<SignInValue>({ auth: "oauth", header: TOKEN_HEADER, token: "", clientId: "", clientSecret: "" });
  const [local, setLocal] = useState(false);
  const submit = useMutation({
    mutationFn: async () => {
      onDone(await api.addConnection({ name, url, auth: signIn.auth, ...(signIn.auth === "token" ? { header: signIn.header, token: signIn.token } : {}), ...(local ? { allowLocal: true } : {}) }));
    },
  });
  const errors = fieldErrors(submit.error, "name", "url");
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        submit.mutate();
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        {PRESETS.map((p) => (
          <Button
            key={p.name}
            size="sm"
            aria-pressed={url === p.url}
            onClick={() => (setName(p.name), setUrl(p.url), setSignIn((s) => ({ ...s, auth: "oauth" })))}
            className="aria-pressed:bg-ink-wash"
          >
            {p.label}
          </Button>
        ))}
      </div>
      <Field label="Name" error={errors.name}>
        {(id, d) => <TextInput id={id} aria-describedby={d} invalid={!!errors.name} value={name} onChange={(e) => setName(e.target.value.toLowerCase())} mono placeholder="notion" />}
      </Field>
      <Field label="MCP server URL" error={errors.url}>
        {(id, d) => (
          <TextInput id={id} aria-describedby={d} invalid={!!errors.url} value={url} onChange={(e) => setUrl(e.target.value)} inputMode="url" mono placeholder="https://mcp.notion.com/mcp" />
        )}
      </Field>
      <SignInFields value={signIn} onChange={setSignIn} />
      <LocalSwitch name={name} host={hostOf(url)} checked={local && !!hostOf(url)} onChange={setLocal} />
      <FormError error={errors.form} />
      <FormActions submit="Add connection" busy="Connecting" pending={submit.isPending} disabled={!name || !url} onCancel={onCancel} />
    </form>
  );
}
