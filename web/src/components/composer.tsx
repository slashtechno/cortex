// Where a message is written: on Home for a new session, and in every chat.
import { ActionIcon, Group, Menu, Textarea, Tooltip } from "@mantine/core";
import { ArrowUp, Paperclip, Plus, RotateCcw, ShieldQuestion, Square } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { newKey, useAction } from "../lib/api.ts";
import { useDraft } from "../lib/draft.ts";
import { putFile } from "../lib/files.ts";
import classes from "./composer.module.css";
import { Tag } from "./tag.tsx";
import { IconButton, Problem } from "./ui.tsx";

export type Mode = "strict" | "auto";

export function Composer(props: {
  draft: string;
  placeholder: string;
  /** The key is the same when the same text is sent again after a problem. */
  onSend: (text: string, key: string) => Promise<unknown>;
  mode: Mode;
  onMode: (mode: Mode) => void;
  /** What it asks before, such as "every change". */
  asksAbout: string;
  /** Where files go that are attached. Null when there is no box to put them in yet. */
  box: string | null;
  /** The choices for this message, such as the model. */
  children?: ReactNode;
  tags?: ReactNode;
  menu?: ReactNode;
  /** Puts the model and mode back to the default. Left out when they are. */
  onRestore?: () => void;
  onStop?: () => void;
  stopping?: boolean;
}) {
  const [text, setText] = useDraft(props.draft);
  const [files, setFiles] = useState<File[]>([]);
  const [dragging, setDragging] = useState(false);
  const attempt = useRef({ text: "", key: "" });
  const picker = useRef<HTMLInputElement>(null);
  const empty = !text.trim() && files.length === 0;

  const submit = useAction(
    async () => {
      const paths = await Promise.all(files.map((file) => upload(props.box, file)));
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

  return (
    <form
      className={classes.composer}
      onSubmit={(event) => {
        event.preventDefault();
        sendNow();
      }}
      aria-label="Message"
      data-dragging={dragging || undefined}
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        attach(event.dataTransfer.files);
      }}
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
        onPaste={(event) => event.clipboardData.files.length > 0 && attach(event.clipboardData.files)}
        onKeyDown={(event) => {
          // On a phone, Enter is the only way to start a new line.
          const phone = matchMedia("(pointer: coarse)").matches;
          if (event.key !== "Enter" || event.shiftKey || phone || event.nativeEvent.isComposing) return;
          event.preventDefault();
          sendNow();
        }}
      />
      {(files.length > 0 || props.mode === "strict" || props.tags) && (
        <Group gap={6} pb={6}>
          {files.map((file) => (
            <Tag
              key={`${file.name}${file.lastModified}`}
              icon={<Paperclip size={14} />}
              name={file.name}
              onRemove={() => setFiles(files.filter((other) => other !== file))}
            />
          ))}
          {props.mode === "strict" && (
            <Tag
              icon={<ShieldQuestion size={14} />}
              name={`Asks before ${props.asksAbout}`}
              onRemove={() => props.onMode("auto")}
            />
          )}
          {props.tags}
        </Group>
      )}
      <Problem error={submit.error} />
      <Group gap={4} wrap="nowrap">
        <Menu position="top-start" shadow="md">
          <Menu.Target>
            <ActionIcon aria-label="Add to this message">
              <Plus size={18} strokeWidth={1.75} />
            </ActionIcon>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item leftSection={<Paperclip size={16} />} onClick={() => picker.current?.click()}>
              Attach files
            </Menu.Item>
            {props.mode === "auto" && (
              <Menu.Item leftSection={<ShieldQuestion size={16} />} onClick={() => props.onMode("strict")}>
                Ask before {props.asksAbout}
              </Menu.Item>
            )}
            {props.menu}
          </Menu.Dropdown>
        </Menu>
        <Group gap={2} flex={1} miw={0}>
          {props.children}
        </Group>
        {props.onRestore && (
          <IconButton icon={RotateCcw} label="Back to the default model and mode" onClick={props.onRestore} />
        )}
        {props.onStop && (
          <Tooltip label="Stop">
            <ActionIcon variant="default" aria-label="Stop" onClick={props.onStop} loading={props.stopping}>
              <Square size={14} fill="currentColor" />
            </ActionIcon>
          </Tooltip>
        )}
        {!(props.onStop && empty) && (
          <Tooltip label="Send">
            <ActionIcon
              variant="filled"
              color="indigo"
              aria-label="Send"
              type="submit"
              disabled={empty}
              loading={submit.isPending}
            >
              <ArrowUp size={18} />
            </ActionIcon>
          </Tooltip>
        )}
      </Group>
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          attach([...(event.currentTarget.files ?? [])]);
          event.currentTarget.value = "";
        }}
      />
    </form>
  );
}

/** Puts a file in the box, where the agent can open it like any other. */
async function upload(box: string | null, file: File): Promise<string> {
  if (!box) throw new Error("Choose a box first");
  const path = `~/uploads/${Date.now().toString(36)}/${file.name}`;
  return (await putFile(box, path, file)).path;
}
