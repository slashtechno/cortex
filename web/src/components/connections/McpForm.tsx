// Adding an MCP server: its URL and how it signs in.
import { useState } from "react";
import type { ConnectionAuth, ConnectionSummary } from "@cortex/shared";
import { api } from "../../lib/api.ts";
import { Button, Field, Select, TextInput, errorText } from "../Form.tsx";
import { LocalSwitch, hostOf } from "./LocalSwitch.tsx";

export function McpForm({ onDone }: { onDone: (c: ConnectionSummary) => void }) {
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [auth, setAuth] = useState<ConnectionAuth>("oauth");
  const [header, setHeader] = useState("Authorization");
  const [token, setToken] = useState("");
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
          onDone(await api.addConnection({ name, url, auth, ...(auth === "token" ? { header, token } : {}), ...(local ? { allowLocal: true } : {}) }));
        } catch (x) {
          setError(errorText(x));
        } finally {
          setBusy(false);
        }
      }}
    >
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
      <Field label="Sign-in">
        {(id) => (
          <Select
            id={id}
            value={auth}
            onChange={(v) => setAuth(v as ConnectionAuth)}
            groups={[
              {
                label: "",
                options: [
                  { value: "oauth", label: "OAuth", detail: "Sign in after adding" },
                  { value: "token", label: "Token", detail: "API key or personal token" },
                  { value: "none", label: "None", detail: "A public server" },
                ],
              },
            ]}
          />
        )}
      </Field>
      {auth === "token" && (
        <div className="grid gap-4 sm:grid-cols-[10rem_minmax(0,1fr)]">
          <Field label="Header">{(id) => <TextInput id={id} value={header} onChange={(e) => setHeader(e.target.value)} className="font-mono text-2" spellCheck={false} />}</Field>
          <Field label="Token" hint={header.toLowerCase() === "authorization" ? "Sent as Bearer <token>." : undefined}>
            {(id, d) => <TextInput id={id} aria-describedby={d} type="password" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" spellCheck={false} />}
          </Field>
        </div>
      )}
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
