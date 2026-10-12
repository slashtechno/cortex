import { useCallback, useEffect, useState } from "react";
import type { ApprovalMode, ReviewSettings } from "@cortex/shared";
import { api, extractError } from "../../lib/api.ts";
import { FormSection } from "../../components/FormSection.tsx";
import { ApprovalModeControl, MODE_HINT } from "../shared/ApprovalModeControl.tsx";
import { TextField } from "./fields.tsx";

/** The approval mode new chats start with, and the model auto mode asks. */
export function ApprovalSection() {
  const [settings, setSettings] = useState<ReviewSettings | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api.settings.review
      .$get()
      .then(async (r) => {
        if (r.ok) setSettings((await r.json()) as ReviewSettings);
        else setError(await extractError(r, "failed to load approval settings"));
      })
      .catch(() => setError("failed to load approval settings — check your connection"));
  }, []);

  const save = useCallback(async (patch: Partial<ReviewSettings>) => {
    setError("");
    try {
      const res = await api.settings.review.$patch({ json: patch });
      if (!res.ok) return setError(await extractError(res, "failed to save approval settings"));
      setSettings((await res.json()) as ReviewSettings);
    } catch {
      setError("failed to save approval settings — check your connection");
    }
  }, []);

  return (
    <FormSection
      title="Approvals"
      description="Strict asks before every shell command and every change made through a connection. Auto asks a small decision model on Ollama, which lets routine calls run and asks about the rest. Auto is not a security boundary."
      error={error}
    >
      <div className="grid max-w-xl gap-4">
        <div className="grid gap-1.5">
          <span className="text-xs font-medium">Mode for new chats</span>
          <div>
            <ApprovalModeControl
              label="Mode for new chats"
              value={settings?.defaultMode ?? "strict"}
              disabled={!settings}
              onChange={(defaultMode: ApprovalMode) => save({ defaultMode })}
            />
          </div>
          <span className="text-xs text-muted-foreground">{MODE_HINT[settings?.defaultMode ?? "strict"]} A chat can change its own mode at any time.</span>
        </div>
        <div className="flex flex-wrap gap-4">
          <TextField
            label="Decision model"
            value={settings?.model}
            placeholder="tev1"
            className="w-56"
            onSave={(model) => model.trim() && save({ model: model.trim() })}
          />
          <TextField
            label="Ollama server"
            value={settings?.url}
            placeholder="http://localhost:11434"
            className="w-72 max-w-full"
            onSave={(url) => url.trim() && save({ url: url.trim() })}
          />
        </div>
        <p className="text-xs text-muted-foreground">
          Use a decision model such as <code>tev1</code>, pulled on that server with <code>ollama pull tev1</code>. A chat model won't work. If the model can't be reached, a call asks.
        </p>
      </div>
    </FormSection>
  );
}
