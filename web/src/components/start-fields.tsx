import { Stack } from "@mantine/core";
import { type Defaults, startWith } from "../../../server/sessions/defaults.ts";
import { useAsksAbout } from "../lib/api.ts";
import { Choose, SettingRow } from "./choose.tsx";
import { ModelPicker } from "./model-picker.tsx";

const asks = { strict: "On", auto: "Off" };

/** What a session starts with: in Settings, for a box, and for a schedule. Each follows what is above it until changed. */
export function StartFields(props: {
  own: Defaults;
  onChange: (own: Defaults) => void;
  /** Where plans are asked for their models, as they are signed in there. Without one, what they said last. */
  box: string | null;
  /** What it follows, and what that is called. Settings follows nothing. */
  above?: { name: string; values: Defaults };
}) {
  const { own, onChange, box } = props;
  const above = startWith(props.above?.values ?? {});
  const now = startWith(props.above?.values ?? {}, own);
  const asksAbout = `Ask before ${useAsksAbout(now.model?.account_id)}`;
  const row = (name: keyof Defaults, inherited: string) => ({
    about: props.above && `${own[name] ? `${props.above.name}: ${inherited}` : `As in ${props.above.name}`}`,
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
      <SettingRow label={asksAbout} {...row("mode", asks[above.mode])}>
        <Choose
          small
          label={asksAbout}
          choices={asks}
          value={now.mode}
          onChange={(mode) => onChange({ ...own, mode })}
        />
      </SettingRow>
    </Stack>
  );
}
