// Something an agent wants to know. It waits for the answer.
import { Button, Checkbox, Group, NumberInput, Radio, Stack, Text, TextInput } from "@mantine/core";
import { MessageCircleQuestion } from "lucide-react";
import type { Field, QuestionItem, Value, Values } from "../../../server/sessions/items.ts";
import { Problem } from "../components/ui.tsx";
import { api, type Session, send, useAction } from "../lib/api.ts";
import { useDraft } from "../lib/draft.ts";
import classes from "./chat.module.css";

const isEmpty = (value: Value) => String(value).trim() === ""; // also of an empty list

export function Question({ item, session }: { item: QuestionItem; session: Session }) {
  const { text, fields, answer, given = [] } = item.data;
  if (answer === "waiting") return <Form item={item} session={session} />;
  return (
    <Group gap="xs" wrap="nowrap" align="flex-start" c="dimmed">
      <MessageCircleQuestion size={15} strokeWidth={1.75} style={{ flex: "none", marginTop: 3 }} />
      <Stack gap={2}>
        {answer !== "answered" && (
          <Text size="sm">
            {answer === "skipped" ? "You skipped this:" : "Not answered:"} {fields[0]?.label ?? text}
          </Text>
        )}
        {given.map(({ label, text }) => (
          <Text key={label} size="sm" style={{ overflowWrap: "anywhere" }}>
            {label} <b>{text}</b>
          </Text>
        ))}
      </Stack>
    </Group>
  );
}

function Form({ item, session }: { item: QuestionItem; session: Session }) {
  const { text, fields } = item.data;
  const [draft, setDraft] = useDraft(`question/${item.id}`);
  const usual = Object.fromEntries(
    fields.flatMap(({ key, usual }) => (usual === undefined ? [] : [[key, usual]])),
  );
  const values: Values = { ...usual, ...JSON.parse(draft || "{}") };
  const reply = useAction(
    (values: Values | null) =>
      send(
        api.sessions[":id"].questions[":item"].$post({
          param: { id: session.id, item: String(item.id) },
          json: { values },
        }),
      ),
    { onSuccess: () => setDraft(""), shown: true },
  );
  const given = Object.fromEntries(
    fields.flatMap(({ key, kind }) => {
      const value = values[key];
      if (value === undefined || isEmpty(value)) return [];
      return [[key, kind === "number" ? Number(value) : value]];
    }),
  );
  const missing = fields.some(({ key, required }) => required && !(key in given));
  return (
    <Stack
      component="form"
      gap="md"
      className={classes.approval}
      aria-label="Question"
      onSubmit={(event) => {
        event.preventDefault();
        if (!missing) reply.mutate(given);
      }}
    >
      <Text fw={600}>{text}</Text>
      {fields.map((field) => (
        <Answer
          key={field.key}
          field={field}
          value={values[field.key]}
          onChange={(value) => setDraft(JSON.stringify({ ...values, [field.key]: value }))}
        />
      ))}
      <Problem error={reply.error} />
      <Group gap="xs">
        <Button
          type="submit"
          variant="filled"
          disabled={missing || Object.keys(given).length === 0}
          loading={reply.isPending && reply.variables !== null}
        >
          Answer
        </Button>
        <Button onClick={() => reply.mutate(null)} loading={reply.isPending && reply.variables === null}>
          Skip
        </Button>
      </Group>
    </Stack>
  );
}

function Answer(props: { field: Field; value?: Value; onChange: (value: Value) => void }) {
  const { field, value, onChange } = props;
  const shared = { label: field.label, description: field.about, withAsterisk: field.required };
  const choices = (Kind: typeof Radio | typeof Checkbox) => (
    <Stack gap="xs" mt="xs">
      {field.choices?.map(({ value, label, about }) => (
        <Kind key={value} value={value} label={label} description={about} />
      ))}
    </Stack>
  );
  switch (field.kind) {
    case "one":
      return (
        <Radio.Group {...shared} value={(value as string) ?? null} onChange={onChange}>
          {choices(Radio)}
        </Radio.Group>
      );
    case "many":
      return (
        <Checkbox.Group {...shared} value={(value as string[]) ?? []} onChange={onChange}>
          {choices(Checkbox)}
        </Checkbox.Group>
      );
    case "yes-no":
      return (
        <Radio.Group
          {...shared}
          value={value === undefined ? null : value ? "Yes" : "No"}
          onChange={(word) => onChange(word === "Yes")}
        >
          <Group mt="xs">
            <Radio value="Yes" label="Yes" />
            <Radio value="No" label="No" />
          </Group>
        </Radio.Group>
      );
    case "number":
      return (
        <NumberInput
          {...shared}
          allowDecimal={!field.whole}
          value={(value as number) ?? ""}
          onChange={onChange}
        />
      );
    default:
      return (
        <TextInput
          {...shared}
          value={(value as string) ?? ""}
          onChange={(event) => onChange(event.currentTarget.value)}
        />
      );
  }
}
