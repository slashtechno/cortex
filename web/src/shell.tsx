// What surrounds every page: the sidebar, which a phone opens with the button at the top left.
import { Anchor, Badge, Box, Button, Drawer, Group, NavLink, Text, Title } from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { Archive, Boxes, CalendarClock, House, type LucideIcon, Plus, Settings } from "lucide-react";
import { type ReactNode, useEffect } from "react";
import { NavLink as RouterLink, useLocation, useNavigate } from "react-router";
import { SessionDot } from "./components/session-dot.tsx";
import { IconButton, SideButton } from "./components/ui.tsx";
import { useBoxes, useSessions } from "./lib/api.ts";
import classes from "./shell.module.css";

const places: { to: string; label: string; icon: LucideIcon }[] = [
  { to: "/", label: "Home", icon: House },
  { to: "/schedules", label: "Schedules", icon: CalendarClock },
  { to: "/boxes", label: "Boxes", icon: Boxes },
  { to: "/settings", label: "Settings", icon: Settings },
];

export function Shell({ children, lost }: { children: ReactNode; lost: boolean }) {
  const open = useSessions().data?.filter(({ archived }) => !archived) ?? [];
  const needs = open.filter(({ waiting }) => waiting).length;
  const [opened, { open: openSide, close }] = useDisclosure();
  const { key } = useLocation();
  useEffect(close, [key]); // whenever another page is opened

  return (
    <SideButton value={{ open: openSide, needs }}>
      <div className={classes.shell}>
        <Box className={classes.beside} visibleFrom="sm">
          <Side needs={needs} />
        </Box>
        <Drawer
          opened={opened}
          onClose={close}
          size="18rem"
          padding={0}
          withCloseButton={false}
          styles={{ body: { height: "100%" } }}
          attributes={{ content: { "aria-label": "Menu" } }}
        >
          <Side needs={needs} />
        </Drawer>
        <main className={classes.main}>
          {lost && (
            <Text className={classes.lost} size="sm" role="status">
              Reconnecting to Cortex
            </Text>
          )}
          {children}
        </main>
      </div>
    </SideButton>
  );
}

function Side({ needs }: { needs: number }) {
  const sessions = useSessions();
  const boxes = useBoxes().data;
  const navigate = useNavigate();
  const open = sessions.data?.filter(({ archived }) => !archived) ?? [];
  return (
    <nav className={classes.side} aria-label="Main">
      <Button
        justify="flex-start"
        flex="none"
        leftSection={<Plus size={17} />}
        onClick={() => navigate("/")}
        mb="xs"
      >
        New session
      </Button>
      {places.map(({ to, label, icon: Icon }) => (
        <NavLink
          key={to}
          component={RouterLink}
          to={to}
          end={to === "/"}
          label={label}
          leftSection={<Icon size={17} strokeWidth={1.75} />}
          rightSection={to === "/" && <Count>{needs}</Count>}
        />
      ))}
      <div className={classes.sessions}>
        {[...Map.groupBy(open, ({ box }) => box)].map(([box, sessions]) => (
          <section key={box}>
            <Group justify="space-between" wrap="nowrap" mt="sm" ml="sm">
              <Title order={2} size="xs" fw={500} lineClamp={1}>
                <Anchor
                  component={RouterLink}
                  to={`/boxes/${encodeURIComponent(box)}`}
                  inherit
                  c="dimmed"
                  underline="hover"
                >
                  {box}
                </Anchor>
              </Title>
              {boxes?.some(({ name }) => name === box) && (
                <IconButton
                  icon={Plus}
                  label={`New session in ${box}`}
                  onClick={() => navigate(`/?box=${encodeURIComponent(box)}`)}
                />
              )}
            </Group>
            {sessions.map((session) => (
              <NavLink
                key={session.id}
                component={RouterLink}
                to={`/session/${session.id}`}
                label={session.title}
                fw={session.seen ? undefined : 600}
                leftSection={<SessionDot session={session} />}
              />
            ))}
          </section>
        ))}
        {sessions.data && sessions.data.length > open.length && (
          <NavLink
            component={RouterLink}
            to="/settings/archive"
            label="Archived"
            leftSection={<Archive size={16} strokeWidth={1.75} />}
          />
        )}
      </div>
    </nav>
  );
}

/** How many sessions need the user. */
const Count = ({ children }: { children: number }) =>
  children > 0 && (
    <Badge size="sm" circle color="var(--warn-surface)" c="var(--warn-text)">
      {children}
    </Badge>
  );
