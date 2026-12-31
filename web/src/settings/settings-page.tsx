import { Tabs } from "@mantine/core";
import { useNavigate, useParams } from "react-router";
import { Page } from "../components/ui.tsx";
import { useMe } from "../lib/api.ts";
import { ArchiveSettings } from "./archive.tsx";
import { GitSettings } from "./git.tsx";
import { ModelSettings } from "./models.tsx";
import { PeopleSettings } from "./people.tsx";
import { PouchSettings } from "./pouch.tsx";
import { SecuritySettings } from "./security.tsx";

const sections = [
  { id: "models", name: "Models", show: ModelSettings },
  { id: "pouch", name: "Pouch", show: PouchSettings },
  { id: "git", name: "Git", show: GitSettings },
  { id: "security", name: "Sign-in", show: SecuritySettings },
  { id: "people", name: "People", show: PeopleSettings, admin: true },
  { id: "archive", name: "Archive", show: ArchiveSettings },
];

/** What all sessions share. A setting of one session, box or schedule is found there instead. */
export function SettingsPage() {
  const { section = "models" } = useParams();
  const navigate = useNavigate();
  const admin = useMe().data?.admin;
  const shown = sections.filter((section) => admin || !section.admin);
  return (
    <Page title="Settings">
      <Tabs
        value={section}
        onChange={(id) => navigate(`/settings/${id}`)}
        variant="pills"
        color="gray"
        keepMounted={false}
      >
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
