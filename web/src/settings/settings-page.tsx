import { Tabs } from "@mantine/core";
import { useNavigate, useParams } from "react-router";
import { Page } from "../components/ui.tsx";
import { useMe } from "../lib/api.ts";
import { AccountSettings } from "./accounts.tsx";
import { ArchiveSettings } from "./archive.tsx";
import { ConnectionSettings } from "./connections.tsx";
import { DefaultSettings } from "./defaults.tsx";
import { GitSettings } from "./git.tsx";
import { MemorySettings } from "./memory.tsx";
import { PeopleSettings } from "./people.tsx";
import { PouchSettings } from "./pouch.tsx";
import { ProfileSettings } from "./profile.tsx";

const sections = [
  { id: "accounts", name: "Accounts", show: AccountSettings },
  { id: "defaults", name: "Defaults", show: DefaultSettings },
  { id: "connections", name: "Connections", show: ConnectionSettings },
  { id: "memory", name: "Memory", show: MemorySettings },
  { id: "pouch", name: "Pouch", show: PouchSettings },
  { id: "git", name: "Git", show: GitSettings },
  { id: "profile", name: "Profile", show: ProfileSettings },
  { id: "people", name: "People", show: PeopleSettings, admin: true },
  { id: "archive", name: "Archive", show: ArchiveSettings },
];

/** What all sessions share. A setting of one session, box or schedule is found there instead. */
export function SettingsPage() {
  const { section } = useParams();
  const navigate = useNavigate();
  const admin = useMe().data?.admin;
  const shown = sections.filter((section) => admin || !section.admin);
  const open = shown.find(({ id }) => id === section) ?? shown[0]!;
  return (
    <Page title="Settings">
      <Tabs value={open.id} onChange={(id) => navigate(`/settings/${id}`)}>
        <Tabs.List mb="lg">
          {shown.map(({ id, name }) => (
            <Tabs.Tab key={id} value={id}>
              {name}
            </Tabs.Tab>
          ))}
        </Tabs.List>
        {shown.map(({ id, show: Show }) => (
          <Tabs.Panel key={id} value={id}>
            <Show />
          </Tabs.Panel>
        ))}
      </Tabs>
    </Page>
  );
}
