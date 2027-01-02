import { PasswordInput } from "@mantine/core";
import { Calendar } from "lucide-react";
import { type ConnectionKind, NewSecret } from "./fields.tsx";

export const calendar: ConnectionKind = {
  icon: Calendar,
  name: "Calendar",
  about: () => "Read only",
  Add: ({ preset, field }) => (
    <PasswordInput label="Link" description={preset.help} autoComplete="off" {...field("link")} />
  ),
  Edit: (props) => <NewSecret label="New link" {...props} />,
};
