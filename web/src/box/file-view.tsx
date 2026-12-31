import { LanguageDescription, type LanguageSupport } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { Button, Group, Text, useComputedColorScheme } from "@mantine/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import CodeMirror from "@uiw/react-codemirror";
import { ArrowLeft, Download } from "lucide-react";
import { useEffect, useState } from "react";
import { Choose } from "../components/choose.tsx";
import { confirm } from "../components/dialogs.tsx";
import { Markdown } from "../components/markdown.tsx";
import { IconButton, Loaded, Problem } from "../components/ui.tsx";
import { useAction } from "../lib/api.ts";
import { Changed, fileUrl, putFile } from "../lib/files.ts";
import classes from "./box.module.css";
import { CannotShow } from "./files.tsx";

const tooLong = 2_000_000; // the editor slows down in a browser past this; the download has no limit

/** Text of files that was changed but not saved, for when the panel was closed over it. */
const unsaved = new Map<string, Draft>();

/** opened is when the version it was made from was written. */
type Draft = { text: string; opened: string };

/** One file: a picture, a page to read, or text to change. */
export default function FileView({ box, path, onClose }: { box: string; path: string; onClose: () => void }) {
  const name = path.split("/").pop()!;
  const colours = useComputedColorScheme();
  const queries = useQueryClient();
  const id = `${box}:${path}`;
  const [draft, setDraft] = useState(unsaved.get(id));
  const text = draft?.text;
  const write = (text: string) => {
    if (file.data?.kind !== "text") return;
    const next = { text, opened: draft?.opened ?? file.data.modified };
    unsaved.set(id, next);
    setDraft(next);
  };
  const leave = () => {
    unsaved.delete(id);
    onClose();
  };
  const [language, setLanguage] = useState<LanguageSupport>();
  const [reading, setReading] = useState(/\.(md|markdown)$/i.test(name));
  const file = useQuery({ queryKey: ["file", box, path], queryFn: () => load(box, path), staleTime: 0 });
  const saved = file.data?.kind === "text" ? file.data.text : undefined;
  const changed = text !== undefined && text !== saved;
  const save = useAction(
    async (replace: boolean) => {
      const { text, opened } = draft!;
      const { modified } = await putFile(box, path, text, replace ? {} : { opened });
      unsaved.delete(id);
      setDraft(undefined);
      queries.setQueryData<Content>(["file", box, path], { kind: "text", text, modified: String(modified) });
    },
    {
      shown: true,
      onError(error) {
        if (error instanceof Changed)
          confirm("Replace the newer version?", `${error.message}.`, "Replace", replace);
      },
    },
  );

  const replace = () => save.mutate(true);

  useEffect(() => {
    LanguageDescription.matchFilename(languages, name)?.load().then(setLanguage);
  }, [name]);
  const close = () =>
    changed ? confirm("Leave without saving?", `Your changes to ${name} are lost.`, "Leave", leave) : leave();

  return (
    <div className={classes.whole}>
      <Group className={classes.fileBar} gap="xs" wrap="nowrap">
        <IconButton icon={ArrowLeft} label="Back to the folder" onClick={close} />
        <Text size="sm" fw={500} truncate flex={1} title={path}>
          {name}
        </Text>
        {/\.(md|markdown)$/i.test(name) && (
          <Choose
            small
            label="Show as"
            value={reading ? "read" : "edit"}
            onChange={(value) => setReading(value === "read")}
            choices={{ read: "Read", edit: "Edit" }}
          />
        )}
        {changed && (
          <Button variant="filled" size="xs" onClick={() => save.mutate(false)} loading={save.isPending}>
            Save
          </Button>
        )}
        <IconButton icon={Download} label="Download" href={fileUrl(box, path, true)} />
      </Group>
      <Problem error={!(save.error instanceof Changed) && save.error} />
      <div className={classes.pane}>
        <Loaded query={file}>
          {(content) => {
            if (content.kind === "picture")
              return <img src={fileUrl(box, path)} alt={name} className={classes.picture} />;
            if (content.kind === "other") return <CannotShow box={box} path={path} why={content.why} />;
            if (reading)
              return (
                <div className={classes.padded}>
                  <Markdown>{text ?? content.text}</Markdown>
                </div>
              );
            return (
              <CodeMirror
                value={text ?? content.text}
                onChange={write}
                theme={colours}
                extensions={language ? [language] : []}
                height="100%"
                style={{ height: "100%", fontSize: 13 }}
                onKeyDown={(event) => {
                  if (event.key !== "s" || !(event.metaKey || event.ctrlKey)) return;
                  event.preventDefault();
                  if (changed) save.mutate(false);
                }}
              />
            );
          }}
        </Loaded>
      </div>
    </div>
  );
}

type Content =
  { kind: "text"; text: string; modified: string } | { kind: "picture" } | { kind: "other"; why: string };

async function load(box: string, path: string): Promise<Content> {
  if (/\.(png|jpe?g|gif|webp|avif|svg|ico)$/i.test(path)) return { kind: "picture" };
  const response = await fetch(fileUrl(box, path));
  if (!response.ok) throw new Error((await response.json()).error);
  if (Number(response.headers.get("content-length")) > tooLong) {
    await response.body?.cancel();
    return { kind: "other", why: "This file is too long to show here." };
  }
  const bytes = await response.arrayBuffer();
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return { kind: "text", text, modified: response.headers.get("x-modified")! };
  } catch {
    return { kind: "other", why: "This file is not text." };
  }
}
