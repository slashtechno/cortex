import { Anchor, Button, CopyButton, Menu, Text, Title } from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import { notifications } from "@mantine/notifications";
import { useQuery } from "@tanstack/react-query";
import {
  Archive,
  ArrowDown,
  ArrowRightLeft,
  CalendarClock,
  Download,
  Gauge,
  PanelRight,
  PencilLine,
  SquareTerminal,
  Trash2,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { StickToBottom, type StickToBottomContext, useStickToBottomContext } from "use-stick-to-bottom";
import type { ModelChoice } from "../../../server/sessions/defaults.ts";
import type { Item } from "../../../server/sessions/items.ts";
import { Apps } from "../box/apps.tsx";
import { Files } from "../box/files.tsx";
import { MoveSessions } from "../box/move-sessions.tsx";
import { Panes } from "../box/panes.tsx";
import { Terminals } from "../box/terminal.tsx";
import { Composer } from "../components/composer.tsx";
import { AskText, confirm } from "../components/dialogs.tsx";
import { ModePicker } from "../components/mode-picker.tsx";
import { ModelPicker } from "../components/model-picker.tsx";
import { Picker } from "../components/picker.tsx";
import { isBusy } from "../components/session-dot.tsx";
import { Empty, IconButton, Loaded, More, PageBar, TextLink } from "../components/ui.tsx";
import {
  api,
  type Session,
  send,
  useAction,
  useChoices,
  useReports,
  useSchedules,
  useSessions,
  useStart,
} from "../lib/api.ts";
import { loadItems } from "../lib/live.ts";
import { ScheduleDialog } from "../schedule/schedule-dialog.tsx";
import { Browser } from "./browser.tsx";
import { Changes } from "./changes.tsx";
import classes from "./chat.module.css";
import { ContextUsed } from "./context-used.tsx";
import { ExportDialog } from "./export-dialog.tsx";
import { ChatItem } from "./items.tsx";
import { currentOf, grouped, Steps, waits } from "./steps.tsx";

export function ChatPage() {
  const { id = "" } = useParams();
  const sessions = useSessions();
  return (
    <Loaded query={sessions}>
      {(all) => {
        const session = all.find((session) => session.id === id);
        return session ? (
          <Chat key={id} session={session} />
        ) : (
          <Empty action={<TextLink to="/">Go to Home</TextLink>}>This session was deleted.</Empty>
        );
      }}
    </Loaded>
  );
}

function Chat({ session }: { session: Session }) {
  const { id, box, folder } = session;
  const param = { id };
  const [search, setSearch] = useSearchParams();
  const narrow = useMediaQuery("(max-width: 1000px)");
  const beside = search.has("show");
  const log = useRef<StickToBottomContext>(null);
  const [scheduling, setScheduling] = useState(false);
  const items = useQuery({
    queryKey: ["items", id],
    queryFn: () => loadItems(id),
  });
  const stop = useAction(() => send(api.sessions[":id"].stop.$post({ param })));
  const start = useStart(box);
  const reports = useReports(id).data ?? {};
  const choices = useChoices(box);
  const asDefault =
    session.mode === start?.mode &&
    session.model === start.model?.model &&
    session.account_id === start.model.account_id &&
    session.agent_mode === (start.model.agent_mode ?? null) &&
    session.effort === null;
  const change = useAction(
    (json: Partial<ModelChoice & Pick<Session, "mode" | "effort">>) =>
      send(api.sessions[":id"].$patch({ param, json })),
    {
      onSuccess: (_data, { account_id }) => {
        const messages = [
          session.state === "working" && "This applies from the agent's next reply.",
          session.state === "background" &&
            "This applies from your next message, which also ends what runs in the background.",
          account_id &&
            account_id !== (session.agent_account ?? account_id) &&
            "With your next message, its agent gets this chat as text.",
        ].filter(Boolean);
        if (messages.length > 0) notifications.show({ message: messages.join(" ") });
      },
    },
  );

  // A result counts as seen once it is on a screen somebody looks at.
  useEffect(() => {
    if (session.seen) return;
    const look = () => {
      if (document.visibilityState === "visible")
        send(api.sessions[":id"].seen.$post({ param: { id } })).catch(() => {});
    };
    look();
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, [id, session.seen]);

  const toggle = () =>
    setSearch(
      (before) => {
        if (beside) before.delete("show");
        else before.set("show", "changes");
        return before;
      },
      { replace: !narrow },
    );

  return (
    <div className={classes.page}>
      <Header session={session} beside={beside} onToggle={toggle} />
      <div className={classes.split}>
        {/* With no room for both, the box takes the place of the chat. */}
        <section className={classes.chat} aria-label="Chat" hidden={beside && narrow}>
          <Loaded query={items}>
            {(items) => (
              <StickToBottom contextRef={log} className={classes.log} resize="instant" initial="instant">
                <StickToBottom.Content className={classes.rows}>
                  <Rows items={visible(items)} session={session} />
                  {isBusy(session) && !session.waiting && (
                    <Text size="sm" c="dimmed" role="status">
                      {stop.isPending
                        ? "Stopping…"
                        : session.state === "background"
                          ? "Running in the background…"
                          : "Working…"}
                    </Text>
                  )}
                  {session.state === "open" && (
                    <Text size="sm" c="dimmed">
                      Done. What it may still run ends after {choices.data?.quiet ?? "some"} minutes without
                      news, as set for this box.{" "}
                      <Anchor component="button" size="sm" onClick={() => stop.mutate()}>
                        End it now
                      </Anchor>
                    </Text>
                  )}
                </StickToBottom.Content>
                <ToNewest waiting={Boolean(session.waiting)} />
              </StickToBottom>
            )}
          </Loaded>
          <div className={classes.composer}>
            {reports.context && <ContextUsed {...reports.context} />}
            <Composer
              draft={id}
              commands={reports.commands}
              placeholder={isBusy(session) ? "Add something while it works" : "Reply"}
              box={box}
              folder={folder}
              onSend={async (text, key) => {
                await send(api.sessions[":id"].messages.$post({ param, json: { text, key } }));
                log.current?.scrollToBottom();
              }}
              menu={
                <Menu.Item leftSection={<CalendarClock size={16} />} onClick={() => setScheduling(true)}>
                  Run on a schedule
                </Menu.Item>
              }
              onStop={isBusy(session) ? () => stop.mutate() : undefined}
              stopping={stop.isPending}
              onRestore={
                start?.model && !asDefault
                  ? () => change.mutate({ mode: start.mode, effort: null, ...start.model })
                  : undefined
              }
            >
              <ModePicker
                account={session.account_id}
                value={session.mode}
                onChange={(mode) => change.mutate({ mode })}
              />
              <ModelPicker
                box={box}
                value={
                  session.account_id
                    ? {
                        account_id: session.account_id,
                        model: session.model,
                        agent_mode: session.agent_mode,
                      }
                    : null
                }
                onChange={(choice) => change.mutate(choice)}
              />
              {reports.efforts && reports.efforts.length > 0 && (
                <Picker
                  quiet
                  search={false}
                  icon={Gauge}
                  label="Effort"
                  choices={[
                    { value: "", label: "Usual effort" },
                    ...reports.efforts.map(({ value, name }) => ({ value, label: name })),
                  ]}
                  value={session.effort ?? ""}
                  onChange={(effort) => change.mutate({ effort: effort || null })}
                />
              )}
            </Composer>
            {scheduling && <ScheduleDialog session={session} onClose={() => setScheduling(false)} />}
          </div>
        </section>
        {beside && (
          <aside className={classes.beside} aria-label="Box">
            <Panes
              panes={{
                Changes: () => <Changes session={session} />,
                Browser: () => <Browser session={session} />,
                Files: () => <Files box={box} start={folder} />,
                Terminal: () => <Terminals box={box} folder={folder} />,
                Apps: () => <Apps box={box} />,
              }}
            />
          </aside>
        )}
      </div>
    </div>
  );
}

function Rows({ items, session }: { items: Item[]; session: Session }) {
  const groups = grouped(items);
  const current = currentOf(groups);
  return groups.map((group, index) =>
    Array.isArray(group) ? (
      <Steps key={group[0]!.id} items={group} session={session} live={isBusy(session) && index === current} />
    ) : (
      <ChatItem key={group.id} item={group} session={session} last={index === groups.length - 1} />
    ),
  );
}

/** What waits for an answer comes last, because an agent can go on while it does. Some thoughts come without text. */
const visible = (items: Item[]) => {
  const shown = items.filter((item) => item.type !== "thinking" || item.data.text.trim());
  return [...shown.filter((item) => !waits(item)), ...shown.filter(waits)];
};

function ToNewest({ waiting }: { waiting: boolean }) {
  const { isAtBottom, scrollToBottom } = useStickToBottomContext();
  if (isAtBottom) return null;
  return (
    <div className={classes.toNewest}>
      {waiting ? (
        <Button
          variant="subtle"
          color="gray"
          leftSection={<ArrowDown size={16} />}
          onClick={() => scrollToBottom()}
        >
          Needs you
        </Button>
      ) : (
        <IconButton icon={ArrowDown} label="Go to the newest" onClick={() => scrollToBottom()} />
      )}
    </div>
  );
}

function Header({ session, beside, onToggle }: { session: Session; beside: boolean; onToggle: () => void }) {
  const navigate = useNavigate();
  const param = { id: session.id };
  const [dialog, setDialog] = useState<"rename" | "move" | "export">();
  const schedules = (useSchedules().data ?? []).filter(({ session_id }) => session_id === session.id);
  const archive = useAction(
    () => send(api.sessions[":id"].archive.$post({ param, json: { archived: !session.archived } })),
    { onSuccess: () => !session.archived && navigate("/") },
  );
  const remove = useAction(() => send(api.sessions[":id"].$delete({ param })), {
    onSuccess: () => navigate("/"),
  });
  return (
    <>
      <PageBar
        title={
          <>
            <Title order={1} lineClamp={1}>
              {session.title}
            </Title>
            <Anchor component={Link} to={`/boxes/${session.box}`} size="xs" c="dimmed" underline="hover">
              {session.box}
            </Anchor>
          </>
        }
        actions={
          <>
            <IconButton
              icon={PanelRight}
              label={beside ? "Hide the box" : "Show changes and files"}
              onClick={onToggle}
            />
            <More label="Session options">
              <Menu.Item leftSection={<PencilLine size={16} />} onClick={() => setDialog("rename")}>
                Rename
              </Menu.Item>
              <Menu.Item leftSection={<ArrowRightLeft size={16} />} onClick={() => setDialog("move")}>
                Move to another box
              </Menu.Item>
              <Menu.Item leftSection={<Download size={16} />} onClick={() => setDialog("export")}>
                Export
              </Menu.Item>
              <CopyButton value={`cortex ${session.id}`}>
                {({ copied, copy }) => (
                  <Menu.Item
                    leftSection={<SquareTerminal size={16} />}
                    onClick={copy}
                    closeMenuOnClick={false}
                  >
                    {copied ? "Copied. Run it in the box." : "Copy terminal command"}
                  </Menu.Item>
                )}
              </CopyButton>
              <Menu.Item leftSection={<Archive size={16} />} onClick={() => archive.mutate()}>
                {session.archived ? "Restore" : "Archive"}
              </Menu.Item>
              <Menu.Divider />
              <Menu.Item
                color="red"
                leftSection={<Trash2 size={16} />}
                onClick={() =>
                  confirm(
                    "Delete this session?",
                    `The chat${schedules.length > 0 ? " and its schedules are" : " is"} deleted for good. Files in the box stay, and so does the agent's own record of it.`,
                    "Delete session",
                    () => remove.mutate(),
                  )
                }
              >
                Delete
              </Menu.Item>
            </More>
          </>
        }
      />
      {dialog === "rename" && (
        <AskText
          title="Rename"
          label="Name"
          button="Rename"
          initial={session.title}
          onClose={() => setDialog(undefined)}
          onSubmit={(title) => send(api.sessions[":id"].$patch({ param, json: { title } }))}
        />
      )}
      {dialog === "move" && (
        <MoveSessions box={session.box} session={session.id} onClose={() => setDialog(undefined)} />
      )}
      {dialog === "export" && <ExportDialog session={session} onClose={() => setDialog(undefined)} />}
    </>
  );
}
