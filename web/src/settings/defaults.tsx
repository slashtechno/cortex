import type { Defaults } from "../../../server/sessions/defaults.ts";
import { StartFields } from "../components/start-fields.tsx";
import { Loaded, Problem, Section } from "../components/ui.tsx";
import { api, send, useAction, useBoxes, useDefaults } from "../lib/api.ts";

export function DefaultSettings() {
  const defaults = useDefaults();
  const running = useBoxes().data?.find(({ status }) => status === "running");
  const save = useAction((json: Defaults) => send(api.defaults.$put({ json })), { shown: true });
  return (
    <Section title="New sessions start with" about="A box can have its own, in the settings of the box.">
      <Loaded query={defaults}>
        {(own) => <StartFields own={own} onChange={save.mutate} box={running?.name ?? null} />}
      </Loaded>
      <Problem error={save.error} />
    </Section>
  );
}
