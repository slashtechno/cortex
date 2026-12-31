// The small parts every page is made of.
import {
  ActionIcon,
  Alert,
  Anchor,
  Box,
  Button,
  Center,
  CopyButton,
  Group,
  Loader,
  Menu,
  Stack,
  Text,
  TextInput,
  Title,
  Tooltip,
} from "@mantine/core";
import type { UseQueryResult } from "@tanstack/react-query";
import { EllipsisVertical, type LucideIcon, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import classes from "./ui.module.css";

/** A page: a bar with its name and actions, and content in a readable column. */
export function Page(props: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className={classes.page}>
      <PageBar title={<Title order={1}>{props.title}</Title>} actions={props.actions} />
      <div className={classes.scroll}>
        <Stack className={classes.column} gap="xl">
          {props.children}
        </Stack>
      </div>
    </div>
  );
}

export const PageBar = (props: { before?: ReactNode; title: ReactNode; actions?: ReactNode }) => (
  <header className={classes.bar}>
    {props.before}
    <div className={classes.barTitle}>{props.title}</div>
    <Group gap="xs" wrap="nowrap">
      {props.actions}
    </Group>
  </header>
);

/** A heading with what belongs to it. */
export const Section = (props: {
  title: string;
  about?: string;
  action?: ReactNode;
  children: ReactNode;
}) => (
  <Stack gap="xs" component="section">
    <Group justify="space-between" mih={34} wrap="nowrap">
      <div>
        <Title order={2}>{props.title}</Title>
        {props.about && (
          <Text size="sm" c="dimmed">
            {props.about}
          </Text>
        )}
      </div>
      {props.action && <div className={classes.action}>{props.action}</div>}
    </Group>
    {props.children}
  </Stack>
);

/** Rows in one frame. */
export const Rows = ({ children }: { children: ReactNode }) => <div className={classes.rows}>{children}</div>;

/** One thing in a list: what it is, a line about it, and what can be done with it. */
export function Row(props: {
  icon?: ReactNode;
  title: ReactNode;
  about?: ReactNode;
  to?: string;
  onClick?: () => void;
  right?: ReactNode;
}) {
  const words = (
    <>
      {props.icon}
      <span className={classes.words}>
        <span className={classes.name}>{props.title}</span>
        {props.about && <span className={classes.about}>{props.about}</span>}
      </span>
    </>
  );
  return (
    <div className={classes.row}>
      {props.to ? (
        <Link className={classes.main} to={props.to}>
          {words}
        </Link>
      ) : props.onClick ? (
        <button type="button" className={classes.main} onClick={props.onClick}>
          {words}
        </button>
      ) : (
        <div className={classes.main}>{words}</div>
      )}
      {props.right && <div className={classes.right}>{props.right}</div>}
    </div>
  );
}

/** A button that is only an icon. The label is read out, and shown on hover. */
export const IconButton = (props: {
  icon: LucideIcon;
  label: string;
  onClick?: () => void;
  /** Makes it a link instead. */
  href?: string;
  loading?: boolean;
  disabled?: boolean;
  filled?: boolean;
}) => (
  <Tooltip label={props.label}>
    <ActionIcon
      aria-label={props.label}
      onClick={props.onClick}
      loading={props.loading}
      disabled={props.disabled}
      {...(props.href && { component: "a", href: props.href })}
      {...(props.filled && { variant: "filled", color: "blue" })}
    >
      <props.icon size={18} strokeWidth={1.75} />
    </ActionIcon>
  </Tooltip>
);

/** The ⋮ at the end of a row or a page, which opens what can be done with it. */
export const More = (props: { label: string; loading?: boolean; children: ReactNode }) => (
  <Menu position="bottom-end" shadow="md">
    <Menu.Target>
      <span>
        <IconButton icon={EllipsisVertical} label={props.label} loading={props.loading} />
      </span>
    </Menu.Target>
    <Menu.Dropdown>{props.children}</Menu.Dropdown>
  </Menu>
);

/** Something to copy to another place. */
export const Copyable = ({ label, value }: { label: string; value: string }) => (
  <Group gap="xs" wrap="nowrap">
    <TextInput
      flex={1}
      aria-label={label}
      value={value}
      readOnly
      styles={{ input: { fontFamily: "var(--mantine-font-family-monospace)" } }}
    />
    <CopyButton value={value}>
      {({ copied, copy }) => <Button onClick={copy}>{copied ? "Copied" : "Copy"}</Button>}
    </CopyButton>
  </Group>
);

export const Problem = ({ error }: { error: Error | null | undefined | false }) =>
  error ? (
    <Alert color="red" icon={<TriangleAlert size={18} />} role="alert">
      {error.message}
    </Alert>
  ) : null;

export const Waiting = () => (
  <Center p="xl">
    <Loader size="sm" aria-label="Loading" />
  </Center>
);

/** Says what would be here, and how to get it. */
export const Empty = (props: { children: ReactNode; action?: ReactNode }) => (
  <Stack align="center" gap="sm" py="xl" ta="center">
    <Text c="dimmed" maw={420}>
      {props.children}
    </Text>
    {props.action}
  </Stack>
);

/** Shows something loaded, or that it is loading, or why it could not be. */
export function Loaded<T>(props: { query: UseQueryResult<T>; children: (data: T) => ReactNode }) {
  const { data, error } = props.query;
  if (data !== undefined) return <>{props.children(data)}</>;
  return error ? <Problem error={error} /> : <Waiting />;
}

/** The state of a session or box: a word where there is room, always a shape and a colour. */
export const Dot = ({ kind, label }: { kind: "on" | "off" | "busy" | "new" | "needs"; label: string }) => (
  <Tooltip label={label}>
    <Box component="span" role="img" aria-label={label} className={classes.dot} data-kind={kind} />
  </Tooltip>
);

export const TextLink = ({ to, children }: { to: string; children: ReactNode }) => (
  <Anchor component={Link} to={to} size="sm">
    {children}
  </Anchor>
);
