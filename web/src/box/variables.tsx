import { Textarea } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { FormDialog } from "../components/dialogs.tsx";
import { Loaded } from "../components/ui.tsx";
import { api, send } from "../lib/api.ts";

/** The environment variables of a box. */
export function Variables({ box, onClose }: { box: string; onClose: () => void }) {
  const saved = useQuery({
    queryKey: ["boxes", box, "variables"],
    queryFn: () => send(api.boxes[":box"].variables.$get({ param: { box } })),
    refetchOnMount: "always", // it is a file in the box, which can change there
  });
  const [typed, setTyped] = useState<string>();
  return (
    <FormDialog
      title={`Variables of ${box}`}
      button="Save"
      onClose={onClose}
      disabled={typed === undefined}
      onSubmit={() => send(api.boxes[":box"].variables.$put({ param: { box }, json: { text: typed! } }))}
    >
      <Loaded query={saved}>
        {({ text }) => (
          <Textarea
            label="One NAME=value in each line"
            description="Every agent and program in this box can read them. Agents have them from your next message on, and everything else once the box restarts."
            autosize
            minRows={5}
            maxRows={16}
            spellCheck={false}
            value={typed ?? text}
            onChange={(event) => setTyped(event.currentTarget.value)}
          />
        )}
      </Loaded>
    </FormDialog>
  );
}
