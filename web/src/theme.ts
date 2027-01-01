// Every colour, size and default of the app. Pages use components, which use these.
import {
  ActionIcon,
  Button,
  Chip,
  type CSSVariablesResolver,
  createTheme,
  Modal,
  NavLink,
  Tabs,
  Tooltip,
} from "@mantine/core";
// Scales of 12 steps, made for this: 1 to 3 are surfaces, 4 to 8 hover, chosen and borders, 11 and 12 text.
// https://www.radix-ui.com/colors shows them. Another scale here changes the whole app.
import {
  green,
  greenDark,
  indigo,
  indigoDark,
  orange,
  orangeDark,
  red,
  redDark,
  sand,
  sandDark,
} from "@radix-ui/colors";

const chosen = { bg: "var(--selected)", text: "var(--mantine-color-text)" };

export const theme = createTheme({
  primaryColor: "indigo",
  primaryShade: { light: 5, dark: 4 }, // the same soft one in both, with dark words on it
  autoContrast: true,
  white: sand.sand1,
  black: sand.sand12,
  colors: {
    indigo: [
      indigo.indigo2,
      indigo.indigo3,
      indigo.indigo4,
      indigo.indigo5,
      indigoDark.indigo11,
      indigo.indigo8,
      indigo.indigo7, // when pointed at
      indigo.indigo9,
      indigo.indigo11,
      indigo.indigo12,
    ],
    // Mantine's components take their greys from these two, light to dark.
    gray: [
      sand.sand2,
      sand.sand4,
      sand.sand5,
      sand.sand6,
      sand.sand7,
      sand.sand10,
      sand.sand11,
      sand.sand11,
      sandDark.sand6,
      sand.sand12,
    ],
    dark: [
      sandDark.sand12,
      sandDark.sand12,
      sandDark.sand11,
      sandDark.sand10,
      sandDark.sand6,
      sandDark.sand4,
      sandDark.sand3,
      sandDark.sand2,
      sandDark.sand1,
      sandDark.sand1,
    ],
  },
  fontFamily: '"Inter Variable", system-ui, sans-serif',
  fontFamilyMonospace: '"JetBrains Mono Variable", ui-monospace, Menlo, monospace',
  fontSizes: { xs: "13px" },
  defaultRadius: "md",
  radius: { md: "8px", lg: "12px" },
  headings: { fontWeight: "600", sizes: { h1: { fontSize: "16px" }, h2: { fontSize: "15px" } } },
  components: {
    Button: Button.extend({ defaultProps: { variant: "default", fw: 500 } }),
    ActionIcon: ActionIcon.extend({ defaultProps: { variant: "subtle", color: "gray", size: "lg" } }),
    Chip: Chip.extend({
      vars: () => ({ root: { "--chip-color": "var(--mantine-primary-color-contrast)" } }),
    }),
    Modal: Modal.extend({
      defaultProps: {
        centered: true,
        overlayProps: { backgroundOpacity: 0.4 },
        closeButtonProps: { "aria-label": "Close" },
      },
    }),
    // What is chosen looks the same in the sidebar and in tabs.
    NavLink: NavLink.extend({
      defaultProps: { noWrap: true, py: 6 },
      styles: { root: { borderRadius: "var(--mantine-radius-md)" } },
      vars: () => ({
        root: { "--nl-bg": chosen.bg, "--nl-hover": chosen.bg, "--nl-color": chosen.text },
        children: {},
      }),
    }),
    Tabs: Tabs.extend({
      // The other way of hiding a kept panel stops what runs in it, such as a shell.
      defaultProps: { variant: "pills", keepMounted: false, keepMountedMode: "display-none" },
      vars: () => ({ root: { "--tabs-color": chosen.bg, "--tabs-text-color": chosen.text } }),
    }),
    Tooltip: Tooltip.extend({ defaultProps: { openDelay: 400, withArrow: false } }),
  },
});

/** What Mantine has no name for, or would make too bright or too pale. */
export const colours: CSSVariablesResolver = () => ({
  variables: {},
  light: {
    "--mantine-color-body": sand.sand3, // the page. Cards, fields and menus are lighter: theme.white
    "--mantine-color-placeholder": sand.sand11,
    "--mantine-color-anchor": indigo.indigo11,
    "--mantine-color-error": red.red11,
    "--mantine-color-red-text": red.red11,
    "--mantine-color-red-6": red.red11, // a menu takes this one
    "--mantine-color-red-light": red.red3,
    "--mantine-color-red-light-color": red.red11,
    "--side": sand.sand4, // what surrounds the page: the sidebar, and code
    "--selected": sand.sand5,
    "--ok": green.green11,
    "--bad": red.red11,
    "--warn": orange.orange11, // only for what waits for you
    "--warn-surface": orange.orange3,
    "--warn-text": orange.orange12,
  },
  dark: {
    "--mantine-color-placeholder": sandDark.sand11,
    "--mantine-color-anchor": indigoDark.indigo11,
    "--mantine-color-error": redDark.red11,
    "--mantine-color-red-text": redDark.red11,
    "--mantine-color-red-6": redDark.red11,
    "--mantine-color-red-light": redDark.red3,
    "--mantine-color-red-light-color": redDark.red11,
    "--side": sandDark.sand1,
    "--selected": sandDark.sand5,
    "--ok": greenDark.green11,
    "--bad": redDark.red11,
    "--warn": orangeDark.orange11,
    "--warn-surface": orangeDark.orange3,
    "--warn-text": orangeDark.orange11,
  },
});

/** For the terminal, which draws itself. */
export const terminalColours = {
  light: {
    background: sand.sand1,
    foreground: sand.sand12,
    cursor: sand.sand12,
    selectionBackground: sand.sand6,
  },
  dark: {
    background: sandDark.sand1,
    foreground: sandDark.sand12,
    cursor: sandDark.sand12,
    selectionBackground: sandDark.sand6,
  },
};
