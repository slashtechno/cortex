import { Button, Menu, Stack, Switch, Textarea, TextInput } from "@mantine/core";
import { useInputState } from "@mantine/hooks";
import { modals } from "@mantine/modals";
import { PencilLine, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { confirm, FormDialog } from "../components/dialogs.tsx";
import { Markdown } from "../components/markdown.tsx";
import { Empty, Loaded, More, Row, Rows, Section } from "../components/ui.tsx";
import { api, type Memory, send, useAction, useMemories, useSkills } from "../lib/api.ts";

/** "quiet-design" is a name for a folder. */
const titleOf = (name: string) => `${name[0]!.toUpperCase()}${name.slice(1).replaceAll("-", " ")}`;

/** Two lists that differ only in when agents read what is in them. */
export function MemorySettings() {
  const memories = useMemories();
  const shipped = useSkills();
  const [open, setOpen] = useState<Memory | "memory" | "skill">();
  const turn = useAction(({ name, on }: { name: string; on: boolean }) =>
    send(api.skills[":name"].$put({ param: { name }, json: { on } })),
  );
  const own = (always: number) =>
    (memories.data ?? [])
      .filter((memory) => memory.always === always)
      .map((memory) => <OwnRow key={memory.id} memory={memory} onOpen={() => setOpen(memory)} />);
  const create = (kind: "memory" | "skill") => (
    <Button leftSection={<Plus size={16} />} onClick={() => setOpen(kind)}>
      Create
    </Button>
  );
  return (
    <Stack gap="xl">
      <Section
        title="Memory"
        about="Every session gets all of it, so keep it short. What is about one project goes in an AGENTS.md there."
        action={create("memory")}
      >
        <Loaded query={memories}>
          {() =>
            own(1).length > 0 ? <Rows>{own(1)}</Rows> : <Empty>Nothing yet, such as a preference.</Empty>
          }
        </Loaded>
      </Section>
      <Section
        title="Skills"
        about="How to do something. Agents read one when a task needs it."
        action={create("skill")}
      >
        <Loaded query={shipped}>
          {(shipped) => (
            <Rows>
              {own(0)}
              {shipped.map(({ name, about, text, on }) => (
                <Row
                  key={name}
                  title={titleOf(name)}
                  about={`${about} Comes with Cortex.`}
                  onClick={() => modals.open({ title: titleOf(name), children: <Markdown>{text}</Markdown> })}
                  right={
                    <Switch
                      aria-label={titleOf(name)}
                      checked={on}
                      onChange={(event) => turn.mutate({ name, on: event.currentTarget.checked })}
                    />
                  }
                />
              ))}
            </Rows>
          )}
        </Loaded>
      </Section>
      {open && (
        <EditMemory
          memory={typeof open === "string" ? undefined : open}
          always={typeof open === "string" ? open === "memory" : Boolean(open.always)}
          onClose={() => setOpen(undefined)}
        />
      )}
    </Stack>
  );
}

function OwnRow({ memory: { id, title }, onOpen }: { memory: Memory; onOpen: () => void }) {
  const remove = useAction(() => send(api.memories[":id"].$delete({ param: { id } })));
  return (
    <Row
      title={title}
      onClick={onOpen}
      right={
        <More label={`Options for ${title}`}>
          <Menu.Item leftSection={<PencilLine size={16} />} onClick={onOpen}>
            Edit
          </Menu.Item>
          <Menu.Item
            color="red"
            leftSection={<Trash2 size={16} />}
            onClick={() =>
              confirm(`Delete ${title}?`, "Agents no longer know it.", "Delete", () => remove.mutate())
            }
          >
            Delete
          </Menu.Item>
        </More>
      }
    />
  );
}

function EditMemory(props: { memory?: Memory; always: boolean; onClose: () => void }) {
  const { memory, always, onClose } = props;
  const [title, setTitle] = useInputState(memory?.title ?? "");
  const [text, setText] = useInputState(memory?.text ?? "");
  const json = { title, text, always };
  const kind = always ? "memory" : "skill";
  return (
    <FormDialog
      title={`${memory ? "Edit" : "New"} ${kind}`}
      button={memory ? "Save" : "Create"}
      onClose={onClose}
      disabled={!title.trim() || !text.trim()}
      onSubmit={() =>
        memory
          ? send(api.memories[":id"].$put({ param: { id: memory.id }, json }))
          : send(api.memories.$post({ json }))
      }
    >
      <TextInput
        label="Title"
        description={always ? undefined : "Says when to read it."}
        placeholder={always ? "Language" : "How to write my invoices"}
        value={title}
        onChange={setTitle}
        data-autofocus
      />
      <Textarea label="Text" autosize minRows={5} maxRows={16} value={text} onChange={setText} />
    </FormDialog>
  );
}
