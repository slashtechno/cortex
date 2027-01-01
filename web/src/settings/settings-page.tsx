import { Box, Flex, NavLink } from "@mantine/core";
import {
  Archive,
  ArrowLeft,
  Boxes,
  GitBranch,
  KeyRound,
  NotebookPen,
  Plug,
  SlidersHorizontal,
  UserRound,
  Users,
} from "lucide-react";
import { Link, useNavigate, useParams } from "react-router";
import { IconButton, Page } from "../components/ui.tsx";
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
  { id: "accounts", name: "Accounts", icon: KeyRound, show: AccountSettings },
  { id: "defaults", name: "Defaults", icon: SlidersHorizontal, show: DefaultSettings },
  { id: "connections", name: "Connections", icon: Plug, show: ConnectionSettings },
  { id: "memory", name: "Memory and skills", icon: NotebookPen, show: MemorySettings },
  { id: "pouch", name: "Pouch", icon: Boxes, show: PouchSettings },
  { id: "git", name: "Git", icon: GitBranch, show: GitSettings },
  { id: "profile", name: "Profile", icon: UserRound, show: ProfileSettings },
  { id: "people", name: "People", icon: Users, show: PeopleSettings, admin: true },
  { id: "archive", name: "Archive", icon: Archive, show: ArchiveSettings },
];

/** What all sessions share. A setting of one session, box or schedule is found there instead. */
export function SettingsPage() {
  const { section } = useParams();
  const navigate = useNavigate();
  const admin = useMe().data?.admin;
  const shown = sections.filter((section) => admin || !section.admin);
  const open = shown.find(({ id }) => id === section) ?? shown[0]!;
  // A phone shows the menu first, and then what was chosen in its place.
  const [menu, content] = section ? (["sm", undefined] as const) : ([undefined, "sm"] as const);
  return (
    <Page
      title="Settings"
      width="62rem"
      before={
        section && (
          <Box hiddenFrom="sm">
            <IconButton icon={ArrowLeft} label="All settings" onClick={() => navigate("/settings")} />
          </Box>
        )
      }
    >
      <Flex gap="xl">
        <Box
          component="nav"
          aria-label="Settings"
          w={{ base: "100%", sm: "11rem" }}
          flex="none"
          visibleFrom={menu}
        >
          {shown.map(({ id, name, icon: Icon }) => (
            <NavLink
              key={id}
              component={Link}
              to={`/settings/${id}`}
              active={id === open.id}
              label={name}
              leftSection={<Icon size={17} strokeWidth={1.75} />}
            />
          ))}
        </Box>
        <Box flex={1} miw={0} visibleFrom={content}>
          <open.show />
        </Box>
      </Flex>
    </Page>
  );
}
