import { MultiFileDiff } from "@pierre/diffs/react";
import { useDiffOptions } from "./diff-options.ts";

/** One change to a file, as the agent described it. */
export default function FileDiff({ path, before, after }: { path: string; before: string; after: string }) {
  const options = useDiffOptions();
  return (
    <MultiFileDiff
      oldFile={{ name: path, contents: before }}
      newFile={{ name: path, contents: after }}
      options={options}
    />
  );
}
