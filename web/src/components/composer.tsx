// Where a message is written: on Home for a new session, and in every chat.
import { Group, Menu, Textarea } from "@mantine/core";
import { ArrowUp, Paperclip, Plus, RotateCcw, Square } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { useDropzone } from "react-dropzone";
import type { SlashCommand } from "../../../server/engines/engine.ts";
import { newKey, useAction } from "../lib/api.ts";
import { useDraft } from "../lib/draft.ts";
import { putFile } from "../lib/files.ts";
import classes from "./composer.module.css";
import { Suggestions } from "./suggestions.tsx";
import { Tag } from "./tag.tsx";
import { IconButton, Problem } from "./ui.tsx";

export function Composer(props: {
  draft: string;
  placeholder: string;
  /** The key is the same when the same text is sent again after a problem. */
  onSend: (text: string, key: string) => Promise<unknown>;
  /** Where files go that are attached. Null when there is no box to put them in yet. */
  box: string | null;
  /** Where the agent works, for finding files after "@". */
  folder: string;
  /** The choices for this message, such as the model. */
  children?: ReactNode;
  tags?: ReactNode;
  menu?: ReactNode;
  /** What the agent offers when a message starts with "/". */
  commands?: SlashCommand[];
  /** Puts the model and approvals back to the default. Left out when they are. */
  onRestore?: () => void;
  onStop?: () => void;
  stopping?: boolean;
}) {
  const [text, setText] = useDraft(props.draft);
  const [files, setFiles] = useState<File[]>([]);
  const attempt = useRef({ text: "", key: "" });
  const empty = !text.trim() && files.length === 0;

  const submit = useAction(
    async () => {
      const paths = await Promise.all(files.map((file, index) => upload(props.box, file, index)));
      const attached = paths.length > 0 ? `\n\nAttached files:\n${paths.join("\n")}` : "";
      if (attempt.current.text !== text || !attempt.current.key) attempt.current = { text, key: newKey() };
      await props.onSend((text.trim() + attached).trim(), attempt.current.key);
      return { text, files };
    },
    {
      // What was typed or attached while it was sent stays.
      onSuccess({ text, files }) {
        attempt.current.key = "";
        setText((now) => (now.startsWith(text) ? now.slice(text.length).trimStart() : now));
        setFiles((now) => now.filter((file) => !files.includes(file)));
      },
      shown: true,
    },
  );
  const sendNow = () => !empty && !submit.isPending && submit.mutate();
  const attach = (added: Iterable<File>) => setFiles((before) => [...before, ...added]);
  const attaching = useDropzone({
    onDrop: attach,
    noPaste: true, // it drops text that comes with a picture
    noClick: true, // only the button opens the list of files
    noKeyboard: true,
  });

  return (
    <form
      {...attaching.getRootProps({ role: "form" })}
      className={classes.composer}
      onSubmit={(event) => {
        event.preventDefault();
        sendNow();
      }}
      aria-label="Message"
      data-dragging={attaching.isDragActive || undefined}
    >
      <Suggestions
        commands={props.commands}
        box={props.box}
        folder={props.folder}
        text={text}
        onChange={setText}
      >
        <Textarea
          variant="unstyled"
          autosize
          minRows={1}
          maxRows={12}
          aria-label={props.placeholder}
          placeholder={props.placeholder}
          value={text}
          onChange={(event) => {
            setText(event.currentTarget.value);
            if (submit.isError) submit.reset();
          }}
          onPaste={(event) => attach(event.clipboardData.files)}
          onKeyDown={(event) => {
            // On a phone, Enter is the only way to start a new line.
            const phone = matchMedia("(pointer: coarse)").matches;
            if (event.key !== "Enter" || event.shiftKey || phone || event.nativeEvent.isComposing) return;
            if (event.defaultPrevented) return; // it chose from the list
            event.preventDefault();
            sendNow();
          }}
        />
      </Suggestions>
      {(files.length > 0 || props.tags) && (
        <Group gap={6} pb={6}>
          {files.map((file) => (
            <Tag
              key={`${file.name}${file.lastModified}`}
              icon={<Paperclip size={14} />}
              name={file.name}
              onRemove={() => setFiles(files.filter((other) => other !== file))}
            />
          ))}
          {props.tags}
        </Group>
      )}
      <Problem error={submit.error} />
      <Group gap={4}>
        <Menu position="top-start" shadow="md">
          <Menu.Target>
            <IconButton icon={Plus} label="Add to this message" />
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item leftSection={<Paperclip size={16} />} onClick={attaching.open}>
              Attach files
            </Menu.Item>
            {props.menu}
          </Menu.Dropdown>
        </Menu>
        {props.children}
        <Group gap={4} wrap="nowrap" ml="auto">
          {props.onRestore && (
            <IconButton icon={RotateCcw} label="Back to the defaults" onClick={props.onRestore} />
          )}
          {props.onStop && (
            <IconButton
              icon={Square}
              label="Stop"
              variant="default"
              onClick={props.onStop}
              loading={props.stopping}
            />
          )}
          {!(props.onStop && empty) && (
            <IconButton
              icon={ArrowUp}
              label="Send"
              type="submit"
              variant="filled"
              color="indigo"
              disabled={empty}
              loading={submit.isPending}
            />
          )}
        </Group>
      </Group>
      <input {...attaching.getInputProps()} />
    </form>
  );
}

/** Puts a file in the box, where the agent can open it like any other. */
async function upload(box: string | null, file: File, index: number): Promise<string> {
  if (!box) throw new Error("Choose a box first");
  // A Mac puts a space in the name of a screenshot that looks like any other but is not, and agents type the usual one.
  const name = file.name.normalize("NFC").replace(/\s+/g, "-");
  const path = `~/uploads/${Date.now().toString(36)}-${index}/${name}`; // two can have the same name
  return (await putFile(box, path, file)).path;
}
