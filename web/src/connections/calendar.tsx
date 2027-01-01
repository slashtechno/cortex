import { PasswordInput } from "@mantine/core";
import { Calendar } from "lucide-react";
import { type ConnectionKind, NewSecret } from "./fields.tsx";

export const calendar: ConnectionKind = {
  icon: Calendar,
  name: "Calendar",
  about: () => "Read only",
  Add: ({ service, field }) => (
    <PasswordInput label="Link" description={service.help} autoComplete="off" {...field("link")} />
  ),
  Edit: (props) => <NewSecret label="New link" {...props} />,
};
