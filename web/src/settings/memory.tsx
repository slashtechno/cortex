import { Button, Switch, Textarea, TextInput } from "@mantine/core";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { confirm, FormDialog } from "../components/dialogs.tsx";
import { Empty, IconButton, Loaded, Row, Rows, Section } from "../components/ui.tsx";
import { api, type Memory, send, useAction, useMemories } from "../lib/api.ts";

export function MemorySettings() {
  const memories = useMemories();
  const [open, setOpen] = useState<Memory | "new">();
  const remove = useAction((id: string) => send(api.memories[":id"].$delete({ param: { id } })));
  return (
    <Section
      title="Memory"
      about="What agents know in every box, unless it is off there. They can suggest more, and you decide."
      action={
        <Button leftSection={<Plus size={16} />} onClick={() => setOpen("new")}>
          Create
        </Button>
      }
    >
      <Loaded query={memories}>
        {(list) =>
          list.length === 0 ? (
            <Empty>Nothing yet. Write down a preference, or how you want something done.</Empty>
          ) : (
            <Rows>
              {list.map((memory) => (
                <Row
                  key={memory.id}
                  title={memory.title}
                  about={memory.always ? "In every session" : "Read when needed"}
                  onClick={() => setOpen(memory)}
                  right={
                    <IconButton
                      icon={Trash2}
                      label={`Delete ${memory.title}`}
                      onClick={() =>
                        confirm(`Delete ${memory.title}?`, "Agents no longer know it.", "Delete", () =>
                          remove.mutate(memory.id),
                        )
                      }
                    />
                  }
                />
              ))}
            </Rows>
          )
        }
      </Loaded>
      {open && <EditMemory memory={open === "new" ? undefined : open} onClose={() => setOpen(undefined)} />}
    </Section>
  );
}

function EditMemory({ memory, onClose }: { memory?: Memory; onClose: () => void }) {
  const [title, setTitle] = useState(memory?.title ?? "");
  const [text, setText] = useState(memory?.text ?? "");
  const [always, setAlways] = useState(Boolean(memory?.always));
  const json = { title, text, always };
  return (
    <FormDialog
      title={memory ? "Edit memory" : "New memory"}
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
        description="Says when it matters."
        placeholder="How to write my invoices"
        value={title}
        onChange={(event) => setTitle(event.currentTarget.value)}
        data-autofocus
      />
      <Textarea
        label="Text"
        autosize
        minRows={5}
        maxRows={16}
        value={text}
        onChange={(event) => setText(event.currentTarget.value)}
      />
      <Switch
        label="In every session"
        description="For a line or two. Otherwise agents see the title, and read it when needed."
        checked={always}
        onChange={(event) => setAlways(event.currentTarget.checked)}
      />
    </FormDialog>
  );
}
