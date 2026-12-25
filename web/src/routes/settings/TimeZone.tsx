// Settings, General: the time zone schedules, Home and the times a model reads use, searchable, with the device's zone one tap away.
import { useMemo } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { zoneOffset } from "@cortex/shared";
import { api, loadError } from "../../lib/api.ts";
import { browserZone, useZoneState } from "../../lib/time.ts";
import { Button, Row, FormError } from "../../components/Form.tsx";
import { SectionTitle } from "../../components/Page.tsx";
import { Select, type Option } from "../../components/Select.tsx";

const USES = "Schedules, the times a model reads and every time shown use it.";
const SOURCE = { saved: USES, server: "The server's zone until one is chosen.", default: "UTC until one is chosen." } as const;

/** Every zone this browser knows, with its offset now; `keep` stays listed even when the browser does not know it (UTC in Chromium). */
function zoneOptions(keep: string[]): Option[] {
  const now = Date.now();
  const zones = [...new Set([...keep, ...Intl.supportedValuesOf("timeZone")])].sort();
  return zones.map((z) => ({ value: z, label: z, tags: [zoneOffset(z, now)] }));
}

export function TimeZone() {
  const qc = useQueryClient();
  const state = useZoneState();
  const device = browserZone();
  const zone = state.data?.zone;
  const options = useMemo(() => zoneOptions(["UTC", ...(zone ? [zone] : [])]), [zone]);

  const choose = useMutation({ mutationFn: api.setTimeZone, onSuccess: (next) => qc.setQueryData(["timezone"], next) });

  return (
    <div>
      <SectionTitle>Time zone</SectionTitle>
      <FormError error={loadError(state)} />
      <Row
        stack
        aside={
          zone && (
            <>
              {device !== zone && (
                <Button onClick={() => choose.mutate(device)} disabled={choose.isPending}>
                  Use this device's zone ({device})
                </Button>
              )}
              <Select label="Time zone" search value={zone} onChange={(v) => choose.mutate(v)} options={options} disabled={choose.isPending} mono className="w-64 max-sm:w-full" />
            </>
          )
        }
      >
        <p className="text-2 text-ink-3">{state.data ? SOURCE[state.data.source] : USES}</p>
      </Row>
      <FormError error={choose.error} className="mt-2" />
    </div>
  );
}
