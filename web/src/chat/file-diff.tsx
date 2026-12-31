import { useComputedColorScheme } from "@mantine/core";
import { MultiFileDiff } from "@pierre/diffs/react";

/** One change to a file, as the agent described it. */
export default function FileDiff({ path, before, after }: { path: string; before: string; after: string }) {
  const themeType = useComputedColorScheme();
  return (
    <MultiFileDiff
      oldFile={{ name: path, contents: before }}
      newFile={{ name: path, contents: after }}
      options={{ themeType, diffStyle: "unified", overflow: "wrap" }}
    />
  );
}
