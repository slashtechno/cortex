// One row of a chat. Nothing here knows which agent it came from.
import {
  Button,
  Checkbox,
  Code,
  Group,
  Loader,
  Modal,
  Stack,
  Text,
  Textarea,
  UnstyledButton,
} from "@mantine/core";
import {
  Bot,
  Check,
  FilePen,
  FileText,
  type LucideIcon,
  PencilLine,
  Search,
  SquareTerminal,
  TriangleAlert,
  Wrench,
  X,
} from "lucide-react";
import { lazy, memo, Suspense, useState } from "react";
import type { Item, Step } from "../../../server/sessions/items.ts";
import { shortPath } from "../box/choose-folder.tsx";
import { Markdown } from "../components/markdown.tsx";
import { Problem } from "../components/ui.tsx";
import { api, type Session, send, useAction } from "../lib/api.ts";
import { fullTime } from "../lib/time.ts";
import classes from "./chat.module.css";
import { SignInDialog } from "./sign-in-dialog.tsx";

const FileDiff = lazy(() => import("./file-diff.tsx"));

type Of<Type extends Item["type"]> = Extract<Item, { type: Type }>;

export const ChatItem = memo(({ item, session, last }: { item: Item; session: Session; last: boolean }) => {
  switch (item.type) {
    case "user":
      return <Message item={item} session={session} />;
    case "text":
      return <Markdown>{item.data.text}</Markdown>;
    case "thinking":
      return (
        <Text size="sm" c="dimmed" truncate>
          {item.data.text.trim().split("\n").pop()}
        </Text>
      );
    case "step":
      return <StepRow step={item.data} />;
    case "approval":
      return <Approval item={item} session={session} />;
    case "note":
      return <Note item={item} session={session} last={last} />;
  }
});

function Message({ item, session }: { item: Of<"user">; session: Session }) {
  const [editing, setEditing] = useState(false);
  const { text, from, sent } = item.data;
  return (
    <div className={classes.message}>
      {from && (
        <Text size="xs" c="dimmed">
          {from}
        </Text>
      )}
      <div className={classes.bubble} title={fullTime(item.created_at)}>
        {text}
      </div>
      <Group gap={4} justify="flex-end" className={classes.under}>
        {!sent && (
          <Text size="xs" c="dimmed">
            {session.working ? "Sent after the current step" : "Not sent"}
          </Text>
        )}
        {!from && (
          <Button
            size="compact-xs"
            variant="subtle"
            color="gray"
            leftSection={<PencilLine size={13} />}
            onClick={() => setEditing(true)}
          >
            Edit
          </Button>
        )}
      </Group>
      {editing && <EditDialog item={item} session={session} onClose={() => setEditing(false)} />}
    </div>
  );
}

/** Changes a message and goes on from there. What came after it leaves the chat. */
function EditDialog({ item, session, onClose }: { item: Of<"user">; session: Session; onClose: () => void }) {
  const [text, setText] = useState(item.data.text);
  const [undoFiles, setUndoFiles] = useState(false);
  const edit = useAction(
    () =>
      send(
        api.sessions[":id"].edit.$post({
          param: { id: session.id },
          json: { item: item.id, text, undoFiles },
        }),
      ),
    { onSuccess: onClose, shown: true },
  );
  return (
    <Modal opened onClose={onClose} title="Edit from here" size="lg">
      <Stack>
        <Textarea
          autosize
          minRows={3}
          maxRows={16}
          aria-label="Message"
          value={text}
          onChange={(event) => setText(event.currentTarget.value)}
          data-autofocus
        />
        <Text size="sm" c="dimmed">
          Everything after this message leaves the chat{session.working ? ", and the agent stops" : ""}.
        </Text>
        {item.data.snapshot && (
          <Checkbox
            label="Also undo file changes made since"
            description={`Puts ${shortPath(session.folder)} back as it was, including changes by you or another session. What Git ignores stays, and so do folders such as node_modules and dist.`}
            checked={undoFiles}
            onChange={(event) => setUndoFiles(event.currentTarget.checked)}
          />
        )}
        <Problem error={edit.error} />
        <Group justify="flex-end" gap="xs">
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="filled"
            onClick={() => edit.mutate()}
            loading={edit.isPending}
            disabled={!text.trim()}
          >
            Send
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

const icons: Record<Step["kind"], LucideIcon> = {
  command: SquareTerminal,
  edit: FilePen,
  read: FileText,
  search: Search,
  tool: Wrench,
  subagent: Bot,
};

/** What it says while it runs or when it failed, and once it is done. */
const verbs: Record<Step["kind"], [string, string]> = {
  command: ["", ""],
  edit: ["Changing ", "Changed "],
  read: ["Reading ", "Read "],
  search: ["Searching for ", "Searched for "],
  tool: ["", ""],
  subagent: ["Subagent: ", "Subagent: "],
};

/** A line that opens to show what went in and what came out. */
function StepRow({ step }: { step: Step }) {
  const [open, setOpen] = useState(false);
  const Icon = icons[step.kind];
  const title = verbs[step.kind][step.status === "done" ? 1 : 0] + step.title.split("\n")[0];
  return (
    <div>
      <UnstyledButton className={classes.step} aria-expanded={open} onClick={() => setOpen(!open)}>
        {step.status === "running" ? (
          <Loader size={14} color="gray" />
        ) : (
          <Icon size={15} strokeWidth={1.75} />
        )}
        <Text inherit truncate ff={step.kind === "command" ? "monospace" : undefined}>
          {title}
        </Text>
        {step.status === "failed" && (
          <Text inherit flex="none" c="var(--bad)">
            did not work
          </Text>
        )}
      </UnstyledButton>
      {open && (
        <Stack gap="xs" mt={6}>
          {step.diffs && <Diffs diffs={step.diffs} />}
          {step.input && !step.diffs && (
            <Code block className={classes.long}>
              {step.input}
            </Code>
          )}
          {step.output && step.kind !== "edit" && (
            <Code block className={classes.long}>
              {step.output}
            </Code>
          )}
          {!step.input && !step.output && !step.diffs && <Text size="sm">Nothing to show.</Text>}
        </Stack>
      )}
    </div>
  );
}

const Diffs = ({ diffs }: { diffs: NonNullable<Step["diffs"]> }) => (
  <Suspense fallback={<Loader size="xs" />}>
    {diffs.map((diff) => (
      <FileDiff key={diff.path + diff.before} {...diff} />
    ))}
  </Suspense>
);

const questions: Record<Step["kind"], string> = {
  command: "Run this command?",
  edit: "Change this file?",
  read: "Read this?",
  search: "Search for this?",
  tool: "Allow this?",
  subagent: "Start this subagent?",
};

const answers = {
  allowed: { icon: Check, text: "You allowed" },
  refused: { icon: X, text: "You refused" },
  gone: { icon: X, text: "Not answered" },
};

function Approval({ item, session }: { item: Of<"approval">; session: Session }) {
  const { title, detail, answer, action, kind = "tool", diffs } = item.data;
  const reply = useAction(
    ({ allowed, always }: { allowed: boolean; always?: boolean }) =>
      send(
        api.sessions[":id"].approvals[":item"].$post({
          param: { id: session.id, item: String(item.id) },
          json: { allowed, always },
        }),
      ),
    { shown: true },
  );
  if (answer !== "waiting") {
    const { icon: Icon, text } = answers[answer];
    return (
      <Group gap="xs" wrap="nowrap" c="dimmed">
        <Icon size={15} strokeWidth={1.75} style={{ flex: "none" }} />
        <Text size="sm" style={{ overflowWrap: "anywhere" }}>
          {text}: {title.split("\n")[0]}
        </Text>
      </Group>
    );
  }
  return (
    <Stack component="section" gap="sm" className={classes.approval} aria-label="Approval">
      <Text fw={600}>{questions[kind]}</Text>
      {diffs ? (
        <Diffs diffs={diffs} />
      ) : (
        <Code block className={classes.long}>
          {title}
          {detail && detail !== title && `\n\n${detail}`}
        </Code>
      )}
      <Problem error={reply.error} />
      <Group gap="xs">
        <Button
          variant="filled"
          onClick={() => reply.mutate({ allowed: true })}
          loading={reply.isPending && reply.variables.allowed && !reply.variables.always}
        >
          Allow
        </Button>
        {action?.rule && (
          <Button
            onClick={() => reply.mutate({ allowed: true, always: true })}
            loading={reply.isPending && reply.variables.always}
          >
            Always allow, in every box
          </Button>
        )}
        <Button
          onClick={() => reply.mutate({ allowed: false })}
          loading={reply.isPending && !reply.variables.allowed}
        >
          Refuse
        </Button>
      </Group>
    </Stack>
  );
}

function Note({ item, session, last }: { item: Of<"note">; session: Session; last: boolean }) {
  const { text, error, signIn } = item.data;
  const [signingIn, setSigningIn] = useState(false);
  const carryOn = useAction(() => send(api.sessions[":id"]["carry-on"].$post({ param: { id: session.id } })));
  return (
    <Group gap="xs" c={error ? "var(--bad)" : "dimmed"} role={error ? "alert" : undefined}>
      {error && <TriangleAlert size={16} strokeWidth={1.75} />}
      <Text size="sm" flex="1 1 12rem" style={{ overflowWrap: "anywhere" }}>
        {text}
      </Text>
      {signIn && (
        <Button size="xs" onClick={() => setSigningIn(true)}>
          Sign in
        </Button>
      )}
      {error && last && !session.working && (
        <Button size="xs" onClick={() => carryOn.mutate()} loading={carryOn.isPending}>
          Try again
        </Button>
      )}
      {signingIn && (
        <SignInDialog
          account={signIn!}
          box={session.box}
          onClose={() => setSigningIn(false)}
          onDone={() => carryOn.mutate()}
        />
      )}
    </Group>
  );
}
