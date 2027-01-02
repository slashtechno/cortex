// One row of a chat. Nothing here knows which agent it came from.
import { Button, Checkbox, Code, Group, Loader, Stack, Text, Textarea, UnstyledButton } from "@mantine/core";
import { useInputState } from "@mantine/hooks";
import {
  Bot,
  Brain,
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
import { lazy, memo, type ReactNode, Suspense, useMemo, useState } from "react";
import { useStickToBottomContext } from "use-stick-to-bottom";
import { goOn, type Item, type Step } from "../../../server/sessions/items.ts";
import { shortPath } from "../box/choose-folder.tsx";
import { FormDialog } from "../components/dialogs.tsx";
import { Markdown } from "../components/markdown.tsx";
import { isBusy } from "../components/session-dot.tsx";
import { Problem } from "../components/ui.tsx";
import { api, newKey, type Session, send, useAction } from "../lib/api.ts";
import { fullTime } from "../lib/time.ts";
import classes from "./chat.module.css";
import { Question } from "./question.tsx";
import { SignInDialog } from "./sign-in-dialog.tsx";

const FileDiff = lazy(() => import("./file-diff.tsx"));
const PatchView = lazy(() => import("./patch-view.tsx"));

type Of<Type extends Item["type"]> = Extract<Item, { type: Type }>;

export const ChatItem = memo(({ item, session, last }: { item: Item; session: Session; last: boolean }) => {
  switch (item.type) {
    case "user":
      return <Message item={item} session={session} />;
    case "text":
      return <Markdown>{item.data.text}</Markdown>;
    case "thinking":
      return <Thought text={item.data.text.trim()} />;
    case "step":
      return <StepRow step={item.data} />;
    case "approval":
      return <Approval item={item} session={session} />;
    case "question":
      return <Question item={item} session={session} />;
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
      <Group gap={4} justify="flex-end">
        {!sent && (
          <Text size="xs" c="dimmed">
            {isBusy(session) ? "Waits for the agent" : "Not sent"}
          </Text>
        )}
        {!from && (
          <Button
            className={classes.edit}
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
  const [text, setText] = useInputState(item.data.text);
  const [undoFiles, setUndoFiles] = useInputState(false);
  // Another text is another edit. The same one sent again is done once.
  const json = useMemo(() => ({ item: item.id, text, undoFiles, key: newKey() }), [item.id, text, undoFiles]);
  return (
    <FormDialog
      title="Edit from here"
      button="Send"
      size="lg"
      onClose={onClose}
      disabled={!text.trim()}
      onSubmit={() => send(api.sessions[":id"].edit.$post({ param: { id: session.id }, json }))}
    >
      <Textarea
        autosize
        minRows={3}
        maxRows={16}
        aria-label="Message"
        value={text}
        onChange={setText}
        data-autofocus
      />
      <Text size="sm" c="dimmed">
        Everything after this message leaves the chat{isBusy(session) ? ", and the agent stops" : ""}.
      </Text>
      {item.data.snapshot && (
        <Checkbox
          label="Also undo file changes made since"
          description={`Puts ${shortPath(session.folder)} back as it was, also what you or another session changed, and deletes files created since. What a .gitignore lists stays as it is, and so do folders such as node_modules and dist. Git commits stay.`}
          checked={undoFiles}
          onChange={setUndoFiles}
        />
      )}
    </FormDialog>
  );
}

/** What a step says while it runs or when it failed, once it is done, and when it asks first. */
const kinds: Record<Step["kind"], { icon: LucideIcon; doing: string; done: string; question: string }> = {
  command: { icon: SquareTerminal, doing: "", done: "", question: "Run this command?" },
  edit: { icon: FilePen, doing: "Changing ", done: "Changed ", question: "Change this file?" },
  read: { icon: FileText, doing: "Reading ", done: "Read ", question: "Read this?" },
  search: { icon: Search, doing: "Searching for ", done: "Searched for ", question: "Search for this?" },
  tool: { icon: Wrench, doing: "", done: "", question: "Allow this?" },
  subagent: { icon: Bot, doing: "Subagent: ", done: "Subagent: ", question: "Start this subagent?" },
};

/** A line that opens to show the rest. */
export function Row({ icon, line, children }: { icon: ReactNode; line: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const { stopScroll } = useStickToBottomContext();
  const toggle = () => {
    stopScroll(); // or the chat goes to its end, away from what was opened
    setOpen(!open);
  };
  return (
    <div>
      <UnstyledButton className={classes.step} aria-expanded={open} onClick={toggle}>
        {icon}
        {line}
      </UnstyledButton>
      {open && (
        <Stack gap="xs" mt={6}>
          {children}
        </Stack>
      )}
    </div>
  );
}

/** Its last line says the most: what the agent is about to do. */
const Thought = ({ text }: { text: string }) => (
  <Row
    icon={<Brain size={15} strokeWidth={1.75} />}
    line={
      <Text inherit truncate>
        {text.split("\n").findLast((line) => /\p{L}/u.test(line)) ?? text}
      </Text>
    }
  >
    <div className={classes.thought}>
      <Markdown>{text}</Markdown>
    </div>
  </Row>
);

/** What went in and what came out. */
function StepRow({ step }: { step: Step }) {
  const { icon: Icon, doing, done } = kinds[step.kind];
  const title = (step.status === "done" ? done : doing) + step.title.split("\n")[0];
  return (
    <Row
      icon={
        step.status === "running" ? <Loader size={14} color="gray" /> : <Icon size={15} strokeWidth={1.75} />
      }
      line={
        <>
          <Text inherit truncate ff={step.kind === "command" ? "monospace" : undefined}>
            {title}
          </Text>
          {step.status === "failed" && (
            <Text inherit flex="none">
              did not work
            </Text>
          )}
        </>
      }
    >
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
    </Row>
  );
}

const Diffs = ({ diffs }: { diffs: NonNullable<Step["diffs"]> }) => (
  <Suspense fallback={<Loader size="xs" />}>
    {diffs.map((diff) =>
      "patch" in diff ? (
        <PatchView key={diff.patch} patch={diff.patch} />
      ) : (
        <FileDiff key={diff.path + diff.before} {...diff} />
      ),
    )}
  </Suspense>
);

const answers = {
  allowed: { icon: Check, text: "You allowed" },
  refused: { icon: X, text: "You refused" },
  gone: { icon: X, text: "Not answered" },
  withdrawn: { icon: X, text: "Withdrawn by the agent" },
};

function Approval({ item, session }: { item: Of<"approval">; session: Session }) {
  const { title, detail, reason, answer, action, site, kind = "tool", diffs } = item.data;
  const reply = useAction(
    (answer: "allow" | "always" | "refuse") =>
      send(
        api.sessions[":id"].approvals[":item"].$post({
          param: { id: session.id, item: String(item.id) },
          json: { allowed: answer !== "refuse", always: answer === "always" },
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
      <Text fw={600}>{kinds[kind].question}</Text>
      {diffs ? (
        <Diffs diffs={diffs} />
      ) : (
        <Code block className={classes.long}>
          {title}
          {detail && detail !== title && `\n\n${detail}`}
        </Code>
      )}
      {reason && (
        <Text size="sm" style={{ whiteSpace: "pre-line", overflowWrap: "anywhere" }}>
          {reason}
        </Text>
      )}
      <Problem error={reply.error} />
      {site && (
        <Text size="sm">
          To allow it, click the Cortex button in that browser. It can be behind the puzzle piece beside the
          address bar.
        </Text>
      )}
      <Group gap="xs">
        {!site && (
          <Button
            variant="filled"
            onClick={() => reply.mutate("allow")}
            loading={reply.isPending && reply.variables === "allow"}
          >
            Allow
          </Button>
        )}
        {action?.rule && session.mode === "auto" && (
          <Button
            onClick={() => reply.mutate("always")}
            loading={reply.isPending && reply.variables === "always"}
          >
            Always allow, in every box
          </Button>
        )}
        <Button
          onClick={() => reply.mutate("refuse")}
          loading={reply.isPending && reply.variables === "refuse"}
        >
          Refuse
        </Button>
      </Group>
    </Stack>
  );
}

function Note({ item, session, last }: { item: Of<"note">; session: Session; last: boolean }) {
  const { text, error, signIn, stopped } = item.data;
  const [signingIn, setSigningIn] = useState(false);
  const carryOn = useAction(() => send(api.sessions[":id"]["carry-on"].$post({ param: { id: session.id } })));
  const sayGoOn = useAction(() =>
    send(
      api.sessions[":id"].messages.$post({ param: { id: session.id }, json: { text: goOn, key: newKey() } }),
    ),
  );
  return (
    <Group gap="xs" c={error && !signIn ? "var(--bad)" : "dimmed"} role={error ? "alert" : undefined}>
      {error && !signIn && <TriangleAlert size={16} strokeWidth={1.75} />}
      <Text size="sm" flex="1 1 12rem" style={{ overflowWrap: "anywhere" }}>
        {text}
      </Text>
      {signIn && last && !isBusy(session) && (
        <Button size="xs" variant="filled" onClick={() => setSigningIn(true)}>
          Set up
        </Button>
      )}
      {error && last && !isBusy(session) && (
        <Button size="xs" onClick={() => carryOn.mutate()} loading={carryOn.isPending}>
          Try again
        </Button>
      )}
      {stopped && last && !isBusy(session) && (
        <Button size="xs" onClick={() => sayGoOn.mutate()} loading={sayGoOn.isPending}>
          Go on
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
