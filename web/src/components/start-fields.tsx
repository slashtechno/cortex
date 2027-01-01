import { Stack } from "@mantine/core";
import { type Defaults, startWith } from "../../../server/sessions/defaults.ts";
import { Choose, SettingRow } from "./choose.tsx";
import { ModelPicker } from "./model-picker.tsx";

const asks = { strict: "On", auto: "Off" };

/** What new sessions start with: in Settings, and for a box, which follows Settings until it has its own. */
export function StartFields(props: {
  own: Defaults;
  onChange: (own: Defaults) => void;
  /** Where plans are asked for their models, as they are signed in there. */
  box: string | null;
  /** Given for a box: what it follows. */
  settings?: Defaults;
}) {
  const { own, onChange, box, settings } = props;
  const above = startWith(settings ?? {});
  const now = startWith(settings ?? {}, own);
  const row = (name: keyof Defaults, inherited: string) => ({
    about: settings && (own[name] ? `In Settings: ${inherited}` : "From Settings"),
    restore: `Back to ${inherited}`,
    onRestore: own[name] && (() => onChange({ ...own, [name]: undefined })),
  });
  return (
    <Stack gap="sm">
      <SettingRow label="Model" {...row("model", above.model?.model ?? "none")}>
        <ModelPicker
          quiet={false}
          box={box}
          value={now.model}
          onChange={(model) => onChange({ ...own, model })}
        />
      </SettingRow>
      <SettingRow label="Ask before every change" {...row("mode", asks[above.mode])}>
        <Choose
          small
          label="Ask before every change"
          choices={asks}
          value={now.mode}
          onChange={(mode) => onChange({ ...own, mode })}
        />
      </SettingRow>
    </Stack>
  );
}
