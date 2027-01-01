import { useComputedColorScheme } from "@mantine/core";

/** How every diff looks: in the colours of the page, one line under the other. */
export const useDiffOptions = () => ({
  themeType: useComputedColorScheme(),
  diffStyle: "unified" as const,
  overflow: "wrap" as const,
  unsafeCSS:
    ":host, [data-diffs-header], [data-diff], [data-file], pre, code { --diffs-bg: var(--mantine-color-default) !important; }",
});
