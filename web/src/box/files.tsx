import { Anchor, Breadcrumbs, Button, Group, Menu, Text } from "@mantine/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Download,
  Eye,
  EyeOff,
  File,
  FilePlus,
  Folder,
  FolderPlus,
  PencilLine,
  Trash2,
  Upload,
} from "lucide-react";
import prettyBytes from "pretty-bytes";
import { lazy, Suspense, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { putFile } from "../components/composer.tsx";
import { AskText, confirm } from "../components/dialogs.tsx";
import { Empty, IconButton, Loaded, More, Row, Rows, Waiting } from "../components/ui.tsx";
import { api, send, useAction } from "../lib/api.ts";
import { when } from "../lib/time.ts";
import classes from "./box.module.css";

const FileView = lazy(() => import("./file-view.tsx"));

export const fileUrl = (box: string, path: string, download = false) =>
  `/api/boxes/${box}/file?path=${encodeURIComponent(path)}${download ? "&download" : ""}`;

/** Look at, change, add and remove the files of a box. The open place is in the address. */
export function Files({ box, start }: { box: string; start: string }) {
  const [search, setSearch] = useSearchParams();
  const queries = useQueryClient();
  const uploads = useRef<HTMLInputElement>(null);
  const [asking, setAsking] = useState<"file" | "folder" | { rename: string }>();
  const [showHidden, setShowHidden] = useState(false);
  const folder = search.get("folder") ?? start;
  const file = search.get("file");
  const open = (name: "folder" | "file", value: string | null) =>
    setSearch((before) => {
      if (value === null) before.delete(name);
      else before.set(name, value);
      return before;
    });

  const listing = useQuery({
    queryKey: ["files", box, folder],
    queryFn: () => send(api.boxes[":box"].files.$get({ param: { box }, query: { path: folder } } as never)),
    staleTime: 0,
  });
  const reload = () => queries.invalidateQueries({ queryKey: ["files", box] });
  const remove = useAction(
    (path: string) => send(api.boxes[":box"].file.$delete({ param: { box }, query: { path } } as never)),
    { onSuccess: reload },
  );
  const upload = useAction(
    (files: File[]) => Promise.all(files.map((added) => putFile(box, `${folder}/${added.name}`, added))),
    { onSuccess: reload },
  );

  if (file)
    return (
      <Suspense fallback={<Waiting />}>
        <FileView key={file} box={box} path={file} onClose={() => open("file", null)} />
      </Suspense>
    );

  const parts = folder.split("/").filter(Boolean);
  return (
    <div className={classes.padded}>
      <Group justify="space-between" mb="sm">
        <Breadcrumbs separatorMargin={6} style={{ flexWrap: "wrap" }}>
          {["", ...parts].map((part, index) => {
            const path = `/${parts.slice(0, index).join("/")}`;
            return (
              <Anchor component="button" key={path} size="sm" onClick={() => open("folder", path)}>
                {part || "/"}
              </Anchor>
            );
          })}
        </Breadcrumbs>
        <Group gap={2}>
          <IconButton
            icon={showHidden ? EyeOff : Eye}
            label={showHidden ? "Leave out hidden files" : "Show hidden files"}
            onClick={() => setShowHidden(!showHidden)}
          />
          <IconButton icon={FilePlus} label="New file" onClick={() => setAsking("file")} />
          <IconButton icon={FolderPlus} label="New folder" onClick={() => setAsking("folder")} />
          <IconButton
            icon={Upload}
            label="Upload files"
            onClick={() => uploads.current?.click()}
            loading={upload.isPending}
          />
          <input
            ref={uploads}
            type="file"
            multiple
            hidden
            onChange={(event) => {
              const files = [...(event.currentTarget.files ?? [])];
              const there = files.filter((file) =>
                listing.data?.entries.some(({ name }) => name === file.name),
              );
              if (there.length === 0) upload.mutate(files);
              else
                confirm(
                  "Replace what is there?",
                  `Already in this folder: ${there.map(({ name }) => name).join(", ")}.`,
                  "Replace",
                  () => upload.mutate(files),
                );
              event.currentTarget.value = "";
            }}
          />
        </Group>
      </Group>
      <Loaded query={listing}>
        {({ entries }) => {
          const shown = entries.filter(({ name }) => showHidden || !name.startsWith("."));
          return shown.length === 0 ? (
            <Empty>{entries.length > 0 ? "Only hidden files are here." : "This folder is empty."}</Empty>
          ) : (
            <Rows>
              {shown.map((entry) => {
                const path = `${folder === "/" ? "" : folder}/${entry.name}`;
                return (
                  <Row
                    key={entry.name}
                    icon={
                      entry.folder ? (
                        <Folder size={17} strokeWidth={1.75} />
                      ) : (
                        <File size={17} strokeWidth={1.75} />
                      )
                    }
                    title={entry.name}
                    about={entry.folder ? undefined : `${prettyBytes(entry.size)}, ${when(entry.modified)}`}
                    onClick={() => open(entry.folder ? "folder" : "file", path)}
                    right={
                      <More label={`Options for ${entry.name}`}>
                        {!entry.folder && (
                          <Menu.Item
                            component="a"
                            href={fileUrl(box, path, true)}
                            leftSection={<Download size={16} />}
                          >
                            Download
                          </Menu.Item>
                        )}
                        <Menu.Item
                          leftSection={<PencilLine size={16} />}
                          onClick={() => setAsking({ rename: entry.name })}
                        >
                          Rename
                        </Menu.Item>
                        <Menu.Item
                          color="red"
                          leftSection={<Trash2 size={16} />}
                          onClick={() =>
                            confirm(
                              `Delete ${entry.name}?`,
                              entry.folder
                                ? "The folder and everything in it is deleted."
                                : "The file is deleted.",
                              "Delete",
                              () => remove.mutate(path),
                            )
                          }
                        >
                          Delete
                        </Menu.Item>
                      </More>
                    }
                  />
                );
              })}
            </Rows>
          );
        }}
      </Loaded>
      {asking && (
        <AskText
          title={
            asking === "file" ? "New file" : asking === "folder" ? "New folder" : `Rename ${asking.rename}`
          }
          label="Name"
          button={typeof asking === "string" ? "Create" : "Rename"}
          initial={typeof asking === "string" ? "" : asking.rename}
          onClose={() => setAsking(undefined)}
          onSubmit={async (name) => {
            const path = `${folder}/${name}`;
            if (asking === "file") await putFile(box, path, "", true);
            else if (asking === "folder")
              await send(api.boxes[":box"].folder.$post({ param: { box }, json: { path } }));
            else
              await send(
                api.boxes[":box"].move.$post({
                  param: { box },
                  json: { from: `${folder}/${asking.rename}`, to: path },
                }),
              );
            await reload();
          }}
        />
      )}
    </div>
  );
}

export const CannotShow = ({ box, path, why }: { box: string; path: string; why: string }) => (
  <Empty
    action={
      <Button component="a" href={fileUrl(box, path, true)} leftSection={<Download size={16} />}>
        Download
      </Button>
    }
  >
    <Text span inherit>
      {why}
    </Text>
  </Empty>
);
