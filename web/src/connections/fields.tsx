// What the form of each kind of connection is given.
import { PasswordInput } from "@mantine/core";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import type { Service } from "../../../server/connections/services.ts";
import type { Connection } from "../lib/api.ts";

/** Everything that can be typed for a new connection. The server takes what its kind needs. */
export const nothingTyped = {
  name: "",
  address: "",
  sender: "",
  user: "",
  secret: "",
  link: "",
  url: "",
  imap: "",
  smtp: "",
  client_id: "",
  client_secret: "",
};

/** Ties an input to one of those: `<TextInput label="Name" {...field("name")} />`. */
type Field = (name: keyof typeof nothingTyped) => {
  value: string;
  onChange: (event: { currentTarget: { value: string } }) => void;
};

/** What was changed in a connection. What is missing stays as it is. */
export type Changes = { secret?: string; sender?: string; folders?: string[] | null };

export type AddProps = { service: Service; field: Field };
export type EditProps = {
  connection: Connection;
  changes: Changes;
  onChange: (changes: Changes) => void;
};

export type ConnectionKind = {
  icon: LucideIcon;
  /** What a new one is called until the user says otherwise. Without it, that is the name of the service. */
  name?: string;
  /** The line under its name in the list. */
  about: (connection: Connection) => string;
  Add: (props: AddProps) => ReactNode;
  Edit: (props: EditProps) => ReactNode;
};

export const NewSecret = ({
  label,
  changes,
  onChange,
}: Omit<EditProps, "connection"> & { label: string }) => (
  <PasswordInput
    label={label}
    placeholder="Unchanged"
    autoComplete="off"
    value={changes.secret ?? ""}
    onChange={(event) => onChange({ secret: event.currentTarget.value || undefined })}
  />
);
