// What surrounds every page: the list of sessions beside it, or a bar of tabs below it on a phone.
import { Badge, Button, Group, NavLink, Text, Title, UnstyledButton } from "@mantine/core";
import { Archive, Boxes, CalendarClock, House, type LucideIcon, Plus, Settings } from "lucide-react";
import type { ReactNode } from "react";
import { NavLink as RouterLink, useLocation, useNavigate } from "react-router";
import { SessionDot } from "./components/session-dot.tsx";
import { useSessions } from "./lib/api.ts";
import classes from "./shell.module.css";

const places: { to: string; label: string; icon: LucideIcon }[] = [
  { to: "/", label: "Home", icon: House },
  { to: "/schedules", label: "Schedules", icon: CalendarClock },
  { to: "/boxes", label: "Boxes", icon: Boxes },
  { to: "/settings", label: "Settings", icon: Settings },
];

export function Shell({ children, lost }: { children: ReactNode; lost: boolean }) {
  const sessions = useSessions();
  const navigate = useNavigate();
  const deep = /^\/(session|boxes)\/./.test(useLocation().pathname); // a phone needs the room there
  const open = sessions.data?.filter(({ archived }) => !archived) ?? [];
  const needs = open.filter(({ waiting }) => waiting).length;

  return (
    <div className={classes.shell} data-deep={deep || undefined}>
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
          {Object.entries(Object.groupBy(open, ({ box }) => `in ${box}`)).map(([place, sessions]) => (
            <section key={place}>
              <Title order={2} size="xs" fw={500} c="dimmed" mt="md" mb={4} mx="sm" lineClamp={1}>
                {sessions![0]!.box}
              </Title>
              {sessions!.map((session) => (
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
      <main className={classes.main}>
        {lost && (
          <Text className={classes.lost} size="sm" role="status">
            Reconnecting to Cortex
          </Text>
        )}
        {children}
      </main>
      <nav className={classes.tabs} aria-label="Main">
        {places.map(({ to, label, icon: Icon }) => (
          <UnstyledButton key={to} component={RouterLink} to={to} end={to === "/"} className={classes.tab}>
            <Group gap={4}>
              <Icon size={20} strokeWidth={1.75} />
              {to === "/" && <Count>{needs}</Count>}
            </Group>
            <Text size="xs" truncate maw="100%">
              {label}
            </Text>
          </UnstyledButton>
        ))}
      </nav>
    </div>
  );
}

/** How many sessions need the user. */
const Count = ({ children }: { children: number }) =>
  children > 0 && (
    <Badge size="sm" circle color="var(--warn-surface)" c="var(--warn-text)">
      {children}
    </Badge>
  );
