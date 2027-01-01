// Every colour, size and default of the app. Pages use components, which use these.
import {
  ActionIcon,
  Button,
  type CSSVariablesResolver,
  createTheme,
  Modal,
  Tabs,
  Tooltip,
} from "@mantine/core";

export const theme = createTheme({
  primaryColor: "blue",
  primaryShade: { light: 7, dark: 4 },
  autoContrast: true,
  fontFamily: '"Inter Variable", system-ui, sans-serif',
  fontFamilyMonospace: '"JetBrains Mono Variable", ui-monospace, Menlo, monospace',
  defaultRadius: "md",
  headings: { fontWeight: "600", sizes: { h1: { fontSize: "16px" }, h2: { fontSize: "15px" } } },
  colors: {
    blue: [
      "#eef3ff",
      "#dbe5ff",
      "#b5c9ff",
      "#8fadff",
      "#86a8ff",
      "#5c86f5",
      "#3f6fe8",
      "#2459d6",
      "#1c49b5",
      "#173c96",
    ],
  },
  components: {
    Button: Button.extend({ defaultProps: { variant: "default", fw: 500 } }),
    ActionIcon: ActionIcon.extend({ defaultProps: { variant: "subtle", color: "gray", size: "lg" } }),
    Modal: Modal.extend({ defaultProps: { centered: true, overlayProps: { backgroundOpacity: 0.4 } } }),
    // What is chosen looks the same here as in the sidebar.
    Tabs: Tabs.extend({
      // The other way of hiding a kept panel stops what runs in it, such as a shell.
      defaultProps: { variant: "pills", keepMounted: false, keepMountedMode: "display-none" },
      styles: { tab: { paddingInline: 12 } },
      vars: () => ({
        root: { "--tabs-color": "var(--selected)", "--tabs-text-color": "var(--mantine-color-text)" },
      }),
    }),
    Tooltip: Tooltip.extend({ defaultProps: { openDelay: 400, withArrow: false } }),
  },
});

const light = {
  "--mantine-color-body": "#fdfdfc", // where you read
  "--mantine-color-text": "#21201c",
  "--mantine-color-dimmed": "#63635e",
  "--mantine-color-default": "#ffffff", // things on top: cards, fields, menus
  "--mantine-color-default-hover": "#efeeec",
  "--mantine-color-default-border": "#dddcd8",
  "--side": "#f1f0ef", // what surrounds it: the sidebar, headings of boxes
  "--hover": "#e9e8e6",
  "--selected": "#e0dfdc",
  "--ok": "#1a7441",
  "--bad": "#b8281f",
  "--warn": "#a04a00", // only for what waits for you
  "--warn-surface": "#fff5e9",
};

const dark: typeof light = {
  "--mantine-color-body": "#191918",
  "--mantine-color-text": "#eeeeec",
  "--mantine-color-dimmed": "#b5b3ad",
  "--mantine-color-default": "#222221",
  "--mantine-color-default-hover": "#2a2a28",
  "--mantine-color-default-border": "#383835",
  "--side": "#111110",
  "--hover": "#2a2a28",
  "--selected": "#34342f",
  "--ok": "#7fd09c",
  "--bad": "#ff9d95",
  "--warn": "#f3b269",
  "--warn-surface": "#2e2415",
};

export const colours: CSSVariablesResolver = () => ({ variables: {}, light, dark });
