// Settings, General: the time zone schedules, Home and the model's clock line use, searchable, with the device's zone one tap away.
import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { zoneOffset } from "@cortex/shared";
import { api } from "../../lib/api.ts";
import { browserZone, useZoneState } from "../../lib/time.ts";
import { Button, Row, errorText } from "../../components/Form.tsx";
import { SectionTitle } from "../../components/Page.tsx";
import { Select, type OptionGroup } from "../../components/Select.tsx";

const SOURCE = { saved: "Schedules, Home, the time a model is told and every time shown use it.", server: "The server's zone until one is chosen.", default: "UTC until one is chosen." } as const;

/** Every zone this browser knows, with its offset now; `keep` stays listed even when the browser does not know it (UTC in Chromium). */
function zoneGroups(keep: string[]): OptionGroup[] {
  const now = Date.now();
  const zones = [...new Set([...keep, ...Intl.supportedValuesOf("timeZone")])].sort();
  return [{ label: "", options: zones.map((z) => ({ value: z, label: z, tags: [zoneOffset(z, now)] })) }];
}

export function TimeZone() {
  const qc = useQueryClient();
  const state = useZoneState();
  const [error, setError] = useState<string | null>(null);
  const device = browserZone();
  const zone = state.data?.zone;
  const groups = useMemo(() => zoneGroups(["UTC", ...(zone ? [zone] : [])]), [zone]);

  async function choose(tz: string) {
    setError(null);
    try {
      qc.setQueryData(["timezone"], await api.setTimeZone(tz));
    } catch (e) {
      setError(errorText(e));
    }
  }

  return (
    <div>
      <SectionTitle>time zone</SectionTitle>
      {state.error && (
        <p role="alert" className="text-2 text-fail">
          {state.error.message}
        </p>
      )}
      <Row
        stack
        aside={
          zone && (
            <>
              {device !== zone && <Button onClick={() => void choose(device)}>Use this device's zone ({device})</Button>}
              <Select label="Time zone" search value={zone} onChange={(v) => void choose(v)} groups={groups} mono className="w-64 max-sm:w-full" />
            </>
          )
        }
      >
        <p className="text-3 text-ink">Time zone</p>
        <p className="text-2 text-ink-3">{state.data ? SOURCE[state.data.source] : "Schedules, Home and the time a model is told use it."}</p>
      </Row>
      {error && (
        <p role="alert" className="mt-2 text-2 text-fail">
          {error}
        </p>
      )}
    </div>
  );
}
