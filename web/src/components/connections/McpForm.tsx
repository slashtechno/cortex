// Adding an MCP server: its URL and how it signs in.
import { useState } from "react";
import { TOKEN_HEADER, type ConnectionSummary } from "@cortex/shared";
import { api } from "../../lib/api.ts";
import { Button, Field, TextInput, errorText } from "../Form.tsx";
import { LocalSwitch, hostOf } from "./LocalSwitch.tsx";
import { SignInFields, type SignInValue } from "./SignIn.tsx";

// Hosted servers that sign in with OAuth; a tap fills the name and address.
const PRESETS = [
  { name: "notion", label: "Notion", url: "https://mcp.notion.com/mcp" },
  { name: "linear", label: "Linear", url: "https://mcp.linear.app/mcp" },
];

export function McpForm({ onDone }: { onDone: (c: ConnectionSummary) => void }) {
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [signIn, setSignIn] = useState<SignInValue>({ auth: "oauth", header: TOKEN_HEADER, token: "", clientId: "", clientSecret: "" });
  const [local, setLocal] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="grid gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          onDone(await api.addConnection({ name, url, auth: signIn.auth, ...(signIn.auth === "token" ? { header: signIn.header, token: signIn.token } : {}), ...(local ? { allowLocal: true } : {}) }));
        } catch (x) {
          setError(errorText(x));
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        {PRESETS.map((p) => (
          <button
            key={p.name}
            type="button"
            aria-pressed={url === p.url}
            onClick={() => (setName(p.name), setUrl(p.url), setSignIn((s) => ({ ...s, auth: "oauth" })))}
            className="press h-8 rounded-1 border border-rule-strong px-3 text-2 text-ink aria-pressed:bg-ink-wash"
          >
            {p.label}
          </button>
        ))}
      </div>
      <Field label="Name">
        {(id, d) => (
          <TextInput
            id={id}
            aria-describedby={d}
            value={name}
            onChange={(e) => setName(e.target.value.toLowerCase())}
            className="font-mono text-2"
            spellCheck={false}
            autoComplete="off"
            placeholder="notion"
          />
        )}
      </Field>
      <Field label="MCP server URL">
        {(id, d) => (
          <TextInput
            id={id}
            aria-describedby={d}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            inputMode="url"
            className="font-mono text-2"
            spellCheck={false}
            autoComplete="off"
            placeholder="https://mcp.notion.com/mcp"
          />
        )}
      </Field>
      <SignInFields value={signIn} onChange={setSignIn} />
      <LocalSwitch name={name} host={hostOf(url)} checked={local && !!hostOf(url)} onChange={setLocal} />
      {error && (
        <p role="alert" className="text-2 text-fail">
          {error}
        </p>
      )}
      <div className="flex justify-end">
        <Button variant="primary" type="submit" disabled={busy || !name || !url}>
          {busy ? "Connecting" : "Add connection"}
        </Button>
      </div>
    </form>
  );
}
