// What surrounds every page: the list of sessions beside it, or a bar of tabs below it on a phone.
import { Button, UnstyledButton } from "@mantine/core";
import { Archive, Boxes, CalendarClock, House, type LucideIcon, Plus, Settings } from "lucide-react";
import type { ReactNode } from "react";
import { NavLink, useLocation, useNavigate } from "react-router";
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
        <Button variant="filled" leftSection={<Plus size={17} />} onClick={() => navigate("/")} mb={8}>
          New session
        </Button>
        {places.map(({ to, label, icon: Icon }) => (
          <NavLink key={to} to={to} end={to === "/"} className={classes.link}>
            <Icon size={17} strokeWidth={1.75} />
            <span className={classes.label}>{label}</span>
            {to === "/" && needs > 0 && <span className={classes.count}>{needs}</span>}
          </NavLink>
        ))}
        {open.length > 0 && <h2 className={classes.heading}>Sessions</h2>}
        <div className={classes.sessions}>
          {open.map((session) => (
            <NavLink key={session.id} to={`/session/${session.id}`} className={classes.link}>
              <SessionDot session={session} />
              <span className={classes.label} data-new={!session.seen || undefined}>
                {session.title}
              </span>
            </NavLink>
          ))}
          {sessions.data && sessions.data.length > open.length && (
            <NavLink to="/settings/archive" className={classes.link}>
              <Archive size={16} strokeWidth={1.75} />
              <span className={classes.label}>Archived</span>
            </NavLink>
          )}
        </div>
      </nav>
      <main className={classes.main}>
        {lost && (
          <p className={classes.lost} role="status">
            Reconnecting to Cortex
          </p>
        )}
        {children}
      </main>
      <nav className={classes.tabs} aria-label="Main">
        {places.map(({ to, label, icon: Icon }) => (
          <UnstyledButton key={to} component={NavLink} to={to} end={to === "/"} className={classes.tab}>
            <Icon size={20} strokeWidth={1.75} />
            {label}
            {to === "/" && needs > 0 && <span className={classes.count}>{needs}</span>}
          </UnstyledButton>
        ))}
      </nav>
    </div>
  );
}
