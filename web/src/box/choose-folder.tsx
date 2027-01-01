import { Text } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { Folder } from "lucide-react";
import { useState } from "react";
import { home } from "../../../server/boxes/shell.ts";
import { FormDialog } from "../components/dialogs.tsx";
import { Picker } from "../components/picker.tsx";
import { Loaded } from "../components/ui.tsx";
import { api, send } from "../lib/api.ts";

export const usualFolder = `${home}/work`;
export const shortPath = (path: string) =>
  `${path}/`.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
const fullPath = (path: string) => (/^[/~]/.test(path) ? path.replace(/^~/, home) : `${home}/${path}`);

/** Where a session works: its changes are shown and undone there. */
export function ChooseFolder(props: {
  box: string;
  folder: string;
  onChoose: (folder: string) => void;
  onClose: () => void;
}) {
  const [folder, setFolder] = useState(props.folder);
  const listing = useQuery({
    queryKey: ["files", props.box, home],
    queryFn: () =>
      send(api.boxes[":box"].files.$get({ param: { box: props.box }, query: { path: home } } as never)),
  });
  return (
    <FormDialog
      title="Work in another folder"
      button="Choose"
      onClose={props.onClose}
      onSubmit={async () => props.onChoose(folder)}
    >
      <Loaded query={listing}>
        {({ entries }) => {
          const folders = entries
            .filter((entry) => entry.folder && !entry.name.startsWith("."))
            .map(({ name }) => `${home}/${name}`);
          return (
            <div>
              <Picker
                label="Choose a folder"
                icon={Folder}
                choices={[...new Set([usualFolder, folder, ...folders])].map((path) => ({
                  value: path,
                  label: shortPath(path),
                }))}
                value={folder}
                onChange={setFolder}
                onCreate={{
                  label: (typed) => `Use ${shortPath(fullPath(typed))}`,
                  run: (typed) => setFolder(fullPath(typed)),
                }}
              />
            </div>
          );
        }}
      </Loaded>
      <Text size="sm" c="dimmed">
        Type a path to use one that is not listed. It is created if it does not exist.
      </Text>
    </FormDialog>
  );
}
