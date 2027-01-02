// What "cortex" shows in a terminal of a box: your sessions there, live, as on the page. To leave changes nothing:
// the agent belongs to Cortex. Bun fetches the packages the first time. Cortex's side is sessions/terminal.ts.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";
import { stripVTControlCharacters } from "node:util";
import { Box, render, Static, Text, useApp, useInput, usePaste } from "ink";
import SelectInput from "ink-select-input";
import TextInput from "ink-text-input";
import { type Dispatch, type SetStateAction, useEffect, useRef, useState } from "react";
import type { Reports } from "../engines/engine.ts";
import type { Field, Item, QuestionItem, Step, Value, Values } from "../sessions/items.ts";
import type { Session } from "../sessions/store.ts";
import type { Told } from "../sessions/terminal.ts";

/** Asks Cortex something. The address is read each time, because it changes when Cortex connects again. */
async function ask(path: string, json?: object, signal?: AbortSignal) {
  let answer: Response;
  try {
    const [url, token] = readFileSync(`${homedir()}/.cortex/address`, "utf8").trim().split(" ");
    const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
    const how = json ? { method: "POST", body: JSON.stringify(json), headers } : { headers };
    answer = await fetch(`${url}${path}`, { ...how, signal });
  } catch {
    throw new Error("Cortex is not connected to this box. Is it running?");
  }
  if (!answer.ok) throw Object.assign(new Error(await answer.text()), { gone: answer.status === 404 });
  return answer;
}

function App({ sessions, id: given }: { sessions: Session[]; id: string }) {
  const [id, setId] = useState(given || (sessions.length === 0 ? "new" : ""));
  if (id === "new") return <NewSession onStart={setId} />;
  if (id) return <Chat id={id} />;
  const items = sessions.map((session) => ({
    value: session.id,
    label: [labelOf(session), plain(session.title)].filter(Boolean).join(": "),
  }));
  return (
    <Box flexDirection="column">
      <SelectInput
        items={[{ value: "new", label: "New session" }, ...items]}
        limit={Math.min(process.stdout.rows - 4, 15)}
        itemComponent={OneLine}
        onSelect={({ value }) => setId(value)}
      />
      <Text dimColor>Up and down to choose, Enter to open, Ctrl+C to leave</Text>
    </Box>
  );
}

const OneLine = ({ label, isSelected }: { label: string; isSelected?: boolean }) => (
  <Text wrap="truncate" color={isSelected ? "cyan" : undefined}>
    {label}
  </Text>
);

const isBusy = (session?: Session) => session?.state === "working" || session?.state === "background";

const labelOf = (session: Session) =>
  session.waiting ? "Needs you" : isBusy(session) ? "Working" : session.seen ? "" : "New";

function NewSession({ onStart }: { onStart(id: string): void }) {
  const [text, setText] = useState("");
  const start = async (text: string, key: string) => {
    const session: Session = await (await ask("/sessions", { text, key, folder: process.cwd() })).json();
    onStart(session.id);
  };
  return (
    <Composer
      text={text}
      setText={setText}
      hint={`A new session in ${process.cwd()}. Ctrl+C leaves.`}
      onSend={start}
    />
  );
}

function Chat({ id }: { id: string }) {
  const { session, link, items, reports, shown, lost } = useChat(id);
  const [text, setText] = useState(""); // stays while a question takes its place
  const question = items.find((item) => item.type === "question" && item.data.answer === "waiting");
  useInput((_input, key) => {
    if (key.escape && isBusy(session)) ask(`/sessions/${id}/stop`, {}).catch(() => {});
  });
  const hint = lost
    ? "Lost Cortex. Trying again. Ctrl+C leaves."
    : session?.waiting && !question
      ? `Answer in Cortex: ${link}`
      : session?.state === "working"
        ? "Working. Esc stops it, Ctrl+C leaves."
        : session?.state === "background"
          ? "Running in the background. Esc stops it, Ctrl+C leaves."
          : session?.failed
            ? `Ctrl+C leaves. On the page: ${link}`
            : "Ctrl+C leaves.";
  return (
    <>
      <Static items={shown}>{(row) => <Row key={row.key} item={row.item} />}</Static>
      {items.map((item) => (
        <Row key={item.id} item={item} live />
      ))}
      {question ? (
        <Answers
          key={question.id}
          fields={(question as QuestionItem).data.fields}
          onDone={(values) => ask(`/sessions/${id}/questions/${question.id}`, { values })}
        />
      ) : (
        <Composer
          text={text}
          setText={setText}
          title={session && plain(session.title)}
          hint={[contextLine(reports.context), hint].filter(Boolean).join("\n")}
          onSend={(text, key) => ask(`/sessions/${id}/messages`, { text, key })}
        />
      )}
    </>
  );
}

const contextLine = (context?: Reports["context"]) =>
  context && `Context: ${short.format(context.used)} of ${short.format(context.size)}`;
const short = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 0 });

/** Asks for one field after the other. What can be chosen has a number. */
function Answers({ fields, onDone }: { fields: Field[]; onDone(values: Values | null): Promise<unknown> }) {
  const [values, setValues] = useState<Values>({});
  const [at, setAt] = useState(0);
  const [text, setText] = useState("");
  const field = fields[at]!;
  const hints: Record<Field["kind"], string> = {
    one: "Type its number.",
    many: "Type the numbers, with commas.",
    "yes-no": "Type y or n.",
    number: "Type a number.",
    text: "Type your answer.",
  };
  const named = field.choices
    ?.filter(({ value }) => [field.usual].flat().includes(value))
    .map(({ label }) => label);
  const usual =
    typeof field.usual === "boolean"
      ? field.usual
        ? "yes"
        : "no"
      : named?.join(", ") || field.usual?.toString();
  const enter = usual
    ? `Enter takes: ${plain(String(usual))}.`
    : field.required
      ? ""
      : "Enter leaves it out.";
  const save = async (typed: string) => {
    const value = typed.trim() ? answerFrom(field, typed.trim()) : field.usual;
    if (value === undefined && (typed.trim() || field.required)) throw new Error("That does not answer it.");
    const now = value === undefined ? values : { ...values, [field.key]: value };
    if (at === fields.length - 1) return onDone(Object.keys(now).length > 0 ? now : null);
    setValues(now);
    setAt(at + 1);
  };
  return (
    <Box marginTop={1} flexDirection="column">
      <Text bold>{plain(field.label)}</Text>
      {field.about && <Text>{plain(field.about)}</Text>}
      {field.choices?.map(({ value, label, about }, index) => (
        <Text key={value}>
          {`  ${index + 1}. ${plain(label)}`}
          {about && <Text dimColor>{`  ${plain(about)}`}</Text>}
        </Text>
      ))}
      <Composer
        key={at}
        text={text}
        setText={setText}
        optional
        hint={`${hints[field.kind]} ${enter} Esc stops the agent.`}
        onSend={save}
      />
    </Box>
  );
}

/** What was typed, or undefined if it is no answer to this. */
function answerFrom({ kind, whole, choices = [] }: Field, typed: string): Value | undefined {
  const chosen = typed.split(/[\s,]+/).map((number) => choices[Number(number) - 1]?.value);
  switch (kind) {
    case "one":
      return chosen.length === 1 ? chosen[0] : undefined;
    case "many":
      return chosen.every((value) => value !== undefined) ? (chosen as string[]) : undefined;
    case "yes-no":
      return /^(y|yes|n|no)$/i.test(typed) ? typed.toLowerCase().startsWith("y") : undefined;
    case "number":
      return (whole ? Number.isInteger : Number.isFinite)(Number(typed)) ? Number(typed) : undefined;
    default:
      return typed;
  }
}

type LiveChat = {
  session?: Session;
  link?: string;
  reports: Partial<Reports>;
  items: Item[];
  shown: { key: number; item: Item }[];
};

/** Follows a chat. Rows that can still change are in "items", and the others stay where they were printed. */
function useChat(id: string) {
  const { exit } = useApp();
  const [chat, setChat] = useState<LiveChat>({ reports: {}, items: [], shown: [] });
  const [lost, setLost] = useState(false);

  useEffect(() => {
    let found = false;
    let chat: LiveChat = { reports: {}, items: [], shown: [] };
    async function follow() {
      // Cortex says something every 15 seconds. After a sleep, a connection can be dead without an end.
      const silent = new AbortController();
      const timer = setTimeout(() => silent.abort(), 35_000);
      try {
        // After a lost connection, from the first row that was not finished.
        const from = chat.items[0]?.id ?? Math.max(0, ...chat.shown.map(({ item }) => item.id));
        const { body } = await ask(
          `/sessions/${id}/live${from ? `?from=${from}` : ""}`,
          undefined,
          silent.signal,
        );
        found = true;
        setLost(false);
        for await (const line of createInterface({ input: Readable.fromWeb(body as never) })) {
          timer.refresh();
          chat = settle(JSON.parse(line) as Told, chat);
          setChat(chat);
        }
      } finally {
        clearTimeout(timer);
      }
    }
    (async () => {
      while (true) {
        try {
          await follow();
        } catch (error) {
          if (!found || (error as { gone?: boolean }).gone) return exit(error as Error);
        }
        setLost(true);
        await sleep(2000);
      }
    })();
  }, [id, exit]);
  return { ...chat, lost };
}

/** Puts in what Cortex told, and has every row printed that will not change any more. */
function settle(told: Told, chat: LiveChat): LiveChat {
  let { session, link, reports, items, shown } = chat;
  const print = (item: Item) => {
    shown = [...shown, { key: shown.length, item }];
  };
  if ("session" in told) ({ session, link } = told);
  else if ("reports" in told) ({ reports } = told);
  else if ("note" in told) {
    items = []; // what was not finished is gone
    print({ id: 0, type: "note", data: { text: told.note } } as Item);
  } else if ("item" in told) {
    const { item } = told;
    // After a lost connection, some rows come again.
    if (shown.some((row) => row.item.id === item.id)) return chat;
    const at = items.findIndex(({ id }) => id === item.id);
    items = at < 0 ? [...items, item] : items.with(at, item);
  }
  // What a working agent wrote last can still grow. What came after it, such as a message, waits behind it.
  const last = items.findLastIndex(({ type }) => type === "text" || type === "thinking" || type === "step");
  const growing = session?.state === "working" && items[last]?.type === "text" ? last : items.length;
  const waits = (item: Item, index: number) => {
    if (item.type === "step") return item.data.status === "running";
    if ((item.type === "approval" || item.type === "question") && item.data.answer === "waiting") return true;
    return index >= growing;
  };
  for (const [index, item] of items.entries()) if (!waits(item, index)) print(item);
  return { session, link, reports, items: items.filter(waits), shown };
}

const verbs: Record<Step["kind"], string> = {
  command: "Ran",
  edit: "Changed",
  read: "Read",
  search: "Searched",
  tool: "Used",
  subagent: "Asked a subagent:",
};

function Row({ item, live }: { item: Item; live?: boolean }) {
  switch (item.type) {
    case "user": {
      const from = item.data.from?.startsWith("a terminal in") ? "" : item.data.from; // that is here
      return (
        <Box marginTop={1}>
          <Text color="cyan">{"> "}</Text>
          <Text>
            {from && <Text dimColor>{`${plain(from)}: `}</Text>}
            <Text bold>{plain(item.data.text)}</Text>
          </Text>
        </Box>
      );
    }
    case "text":
      // While it grows, only its end, or a long one would not fit on the screen.
      return (
        <Box
          marginTop={1}
          {...(live && { maxHeight: 8, overflow: "hidden", justifyContent: "flex-end" })}
          flexDirection="column"
        >
          <Box flexShrink={0}>
            <Text>{plain(item.data.text)}</Text>
          </Box>
        </Box>
      );
    case "step": {
      const { kind, title, status } = item.data;
      return (
        <Text wrap="truncate">
          <Text
            dimColor
          >{`  ${status === "running" ? "Now: " : `${verbs[kind]} `}${plain(title).split("\n")[0]}`}</Text>
          {status === "failed" && <Text color="red"> failed</Text>}
        </Text>
      );
    }
    case "approval": {
      const { title, detail, reason, answer } = item.data;
      if (answer !== "waiting") return <Text dimColor>{`  ${plain(title)}: ${answer}`}</Text>;
      return (
        <Box marginTop={1} flexDirection="column">
          <Text color="yellow">{`Needs your answer: ${plain(title)}`}</Text>
          <Text wrap="truncate">{plain(detail).split("\n").slice(0, 5).join("\n")}</Text>
          {reason && <Text>{plain(reason)}</Text>}
        </Box>
      );
    }
    case "question": {
      const { text, fields, given = [], answer } = item.data;
      if (answer === "waiting") return <Text color="yellow">{plain(text)}</Text>;
      return (
        <Box flexDirection="column">
          {answer !== "answered" && (
            <Text
              dimColor
            >{`  ${answer === "skipped" ? "Skipped" : "Not answered"}: ${plain(fields[0]?.label ?? text)}`}</Text>
          )}
          {given.map(({ label, text }) => (
            <Text key={label} dimColor>{`  ${plain(label)} ${plain(text)}`}</Text>
          ))}
        </Box>
      );
    }
    case "note":
      return (
        <Text color={item.data.error ? "red" : undefined} dimColor={!item.data.error}>
          {plain(item.data.text)}
        </Text>
      );
    default:
      return null;
  }
}

/** What an agent wrote must not be able to steer the terminal. */
const plain = (text: string) =>
  stripVTControlCharacters(text)
    .replaceAll("\t", "  ")
    .replace(/[^\P{Cc}\n]/gu, "")
    .trimEnd();

type ComposerProps = {
  text: string;
  setText: Dispatch<SetStateAction<string>>;
  title?: string;
  hint: string;
  /** Enter also sends nothing. */
  optional?: boolean;
  onSend(text: string, key: string): Promise<unknown>;
};

function Composer({ text, setText, title, hint, optional, onSend }: ComposerProps) {
  const [filled, setFilled] = useState(0); // a new field each time, or its cursor stays before the new text
  const [problem, setProblem] = useState("");
  const unsent = useRef({ text: "", key: "" }); // sent again, it keeps its key
  usePaste((more) => {
    setText((text) => text + more.replace(/\r\n?/g, "\n"));
    setFilled((count) => count + 1);
  });
  const send = async () => {
    if (!text.trim() && !optional) return;
    setText("");
    setProblem("");
    if (unsent.current.text !== text) unsent.current = { text, key: randomUUID() };
    try {
      await onSend(text, unsent.current.key);
      unsent.current = { text: "", key: "" };
    } catch (error) {
      setText(text);
      setFilled((count) => count + 1);
      setProblem((error as Error).message);
    }
  };
  return (
    <Box marginTop={1} flexDirection="column">
      {problem && <Text color="red">{problem}</Text>}
      {title && (
        <Text bold wrap="truncate">
          {title}
        </Text>
      )}
      <Text dimColor>{hint}</Text>
      <Box>
        <Text color="cyan">{"> "}</Text>
        <TextInput key={filled} value={text} onChange={setText} onSubmit={send} />
      </Box>
    </Box>
  );
}

/** Shows a session, or the list of them, until the user leaves. */
export async function show(id: string) {
  const sessions: Session[] = id ? [] : await (await ask("/sessions")).json();
  await render(<App sessions={sessions} id={id} />).waitUntilExit();
}
