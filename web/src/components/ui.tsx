// The small parts every page is made of.
import {
  ActionIcon,
  type ActionIconProps,
  Alert,
  Anchor,
  Box,
  Button,
  Center,
  CopyButton,
  Group,
  Indicator,
  Loader,
  Menu,
  Stack,
  Text,
  TextInput,
  Title,
  Tooltip,
  UnstyledButton,
} from "@mantine/core";
import type { UseQueryResult } from "@tanstack/react-query";
import {
  Circle,
  CircleCheck,
  CircleQuestionMark,
  EllipsisVertical,
  type LucideIcon,
  Menu as MenuIcon,
  TriangleAlert,
} from "lucide-react";
import { type ComponentProps, createContext, type ReactNode, useContext } from "react";
import { Link } from "react-router";
import classes from "./ui.module.css";

/** A page: a bar with its name and actions, and content in a readable column. */
export function Page(props: {
  title: string;
  before?: ReactNode;
  actions?: ReactNode;
  width?: string;
  children: ReactNode;
}) {
  return (
    <div className={classes.page}>
      <PageBar before={props.before} title={<Title order={1}>{props.title}</Title>} actions={props.actions} />
      <div className={classes.scroll}>
        <Stack maw={props.width ?? "48rem"} mx="auto" gap="xl">
          {props.children}
        </Stack>
      </div>
    </div>
  );
}

/** Opens the sidebar where there is no room for it. Shell gives this to every page. */
export const SideButton = createContext({ open() {}, needs: 0 });

export const PageBar = (props: { before?: ReactNode; title: ReactNode; actions?: ReactNode }) => {
  const side = useContext(SideButton);
  return (
    <header className={classes.bar}>
      <Box hiddenFrom="sm">
        <Indicator disabled={side.needs === 0} color="var(--warn)" offset={6}>
          <IconButton
            icon={MenuIcon}
            label={side.needs > 0 ? "Open the menu. A session needs you." : "Open the menu"}
            onClick={side.open}
          />
        </Indicator>
      </Box>
      {props.before}
      <Box flex={1} miw={0}>
        {props.title}
      </Box>
      <Group gap="xs" wrap="nowrap">
        {props.actions}
      </Group>
    </header>
  );
};

/** A heading with what belongs to it. */
export const Section = (props: {
  title: string;
  about?: string;
  action?: ReactNode;
  children: ReactNode;
}) => (
  <Stack gap="xs" component="section">
    <Group justify="space-between" wrap="nowrap">
      <div>
        <Title order={2}>{props.title}</Title>
        {props.about && (
          <Text size="sm" c="dimmed">
            {props.about}
          </Text>
        )}
      </div>
      {props.action && <Box flex="none">{props.action}</Box>}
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
      <Box component="span" flex={1} miw={0}>
        <Text span display="block" fw={500}>
          {props.title}
        </Text>
        {props.about && (
          <Text span display="block" size="xs" c="dimmed">
            {props.about}
          </Text>
        )}
      </Box>
    </>
  );
  return (
    <div className={classes.row}>
      {props.to ? (
        <Link className={classes.main} to={props.to}>
          {words}
        </Link>
      ) : props.onClick ? (
        <UnstyledButton className={classes.main} onClick={props.onClick}>
          {words}
        </UnstyledButton>
      ) : (
        <div className={classes.main}>{words}</div>
      )}
      {props.right && <div className={classes.right}>{props.right}</div>}
    </div>
  );
}

/** A button that is only an icon. The label is read out, and shown on hover. */
export const IconButton = ({
  icon: Icon,
  label,
  ...rest
}: { icon: LucideIcon; label: string } & ActionIconProps & ComponentProps<"button">) => (
  <Tooltip label={label}>
    <ActionIcon aria-label={label} {...rest}>
      <Icon size={18} strokeWidth={1.75} />
    </ActionIcon>
  </Tooltip>
);

/** The ⋮ at the end of a row or a page, which opens what can be done with it. */
export const More = (props: { label: string; loading?: boolean; children: ReactNode }) => (
  <Menu position="bottom-end" shadow="md">
    <Menu.Target>
      <IconButton icon={EllipsisVertical} label={props.label} loading={props.loading} />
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

export const Problem = ({
  error,
  onRetry,
}: {
  error: Error | null | undefined | false;
  onRetry?: () => unknown;
}) =>
  error ? (
    <Alert color="red" style={{ overflowWrap: "anywhere" }} icon={<TriangleAlert size={18} />} role="alert">
      {error.message}
      {onRetry && (
        <Button size="xs" mt="xs" display="block" onClick={() => onRetry()}>
          Try again
        </Button>
      )}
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
  const { data, error, refetch } = props.query;
  if (data !== undefined) return <>{props.children(data)}</>;
  return error ? <Problem error={error} onRetry={refetch} /> : <Waiting />;
}

/** Loads a list and shows a row for each thing in it, or says what would be there. */
export const LoadedRows = <T,>(props: {
  query: UseQueryResult<T[]>;
  empty: string;
  children: (item: T) => ReactNode;
}) => (
  <Loaded query={props.query}>
    {(list) => (list.length > 0 ? <Rows>{list.map(props.children)}</Rows> : <Empty>{props.empty}</Empty>)}
  </Loaded>
);

const states = {
  on: <Circle size={10} fill="var(--ok)" color="var(--ok)" />,
  off: <Circle size={10} color="var(--mantine-color-dimmed)" />,
  busy: <Loader size={15} color="var(--mantine-color-dimmed)" />,
  new: <CircleCheck size={17} color="var(--ok)" />,
  needs: <CircleQuestionMark size={17} color="var(--warn)" />,
  failed: <TriangleAlert size={17} color="var(--bad)" />,
};

/** The state of a session or box. */
export const Dot = ({ kind, label }: { kind: keyof typeof states; label: string }) => (
  <Tooltip label={label}>
    <Center component="span" role="img" aria-label={label} w={18} flex="none">
      {states[kind]}
    </Center>
  </Tooltip>
);

export const TextLink = ({ to, children }: { to: string; children: ReactNode }) => (
  <Anchor component={Link} to={to} size="sm">
    {children}
  </Anchor>
);
