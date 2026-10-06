import { FormSection } from "../../components/FormSection.tsx";
import { Field } from "../../components/Field.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select.tsx";
import { TextField } from "./fields.tsx";
import { useConfigSection } from "./useConfigSection.ts";

interface NotificationsConfig {
  notifications?: { url?: string; format?: "text" | "json" };
}

const FORMAT_LABELS = { text: "Plain text (ntfy)", json: "JSON" } as const;

export function NotificationsSection() {
  const { value: cfg, save, error } = useConfigSection<NotificationsConfig>("failed to save notifications");
  return (
    <FormSection
      title="Notifications"
      description="Where to send a notice when an approval is waiting, or when a scheduled task fails for good or is deactivated after repeated failures. Leave the URL empty for no notices. A link back to the chat is included when CORTEX_PUBLIC_URL is set."
      error={error}
    >
      <div className="flex max-w-xl flex-col gap-4">
        <TextField
          label="URL"
          className="max-w-xl"
          value={cfg?.notifications?.url}
          placeholder="https://ntfy.sh/your-topic"
          onSave={(url) => save({ notifications: { url } })}
        />
        <Field label="Format">
          <Select
            value={cfg?.notifications?.format ?? "text"}
            disabled={!cfg}
            onValueChange={(format) => save({ notifications: { format } })}
          >
            <SelectTrigger className="max-w-56">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(FORMAT_LABELS).map(([key, label]) => (
                <SelectItem key={key} value={key}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>
    </FormSection>
  );
}
