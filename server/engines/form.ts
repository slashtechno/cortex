// A question in the Agent Client Protocol is a form, described as a JSON Schema. This puts it in Cortex's own words.
import type {
  CreateElicitationRequest,
  ElicitationPropertySchema,
  ElicitationSchema,
} from "@agentclientprotocol/sdk/experimental/v2";
import type { Field, Form } from "../sessions/items.ts";

export function formIn(request: CreateElicitationRequest): Form {
  const { properties = {}, required } = (request as { requestedSchema: ElicitationSchema }).requestedSchema;
  return {
    text: request.message,
    fields: Object.entries(properties).map(([key, schema]) => ({
      ...fieldFrom(schema),
      key,
      label: schema.title ? String(schema.title) : key,
      about: schema.description ? String(schema.description) : undefined,
      required: required?.includes(key) ?? false,
    })),
  };
}

type Choices = {
  enum?: string[] | null;
  oneOf?: { const: string; title: string; description?: string | null }[] | null;
  anyOf?: Choices["oneOf"];
};

function choicesIn({ oneOf, anyOf, enum: values }: Choices): Field["choices"] {
  const titled = oneOf ?? anyOf;
  if (titled)
    return titled.map((one) => ({ value: one.const, label: one.title, about: one.description ?? undefined }));
  return values?.map((value) => ({ value, label: value }));
}

function fieldFrom(schema: ElicitationPropertySchema): Pick<Field, "kind" | "whole" | "choices" | "usual"> {
  const usual = (schema.default ?? undefined) as Field["usual"];
  switch (schema.type) {
    case "number":
    case "integer":
      return { kind: "number", whole: schema.type === "integer", usual };
    case "boolean":
      return { kind: "yes-no", usual };
    case "array":
      return { kind: "many", usual, choices: choicesIn(schema.items as Choices) ?? [] };
    default: {
      const choices = choicesIn(schema as Choices);
      return { kind: choices ? "one" : "text", usual, choices };
    }
  }
}
