import { Stack } from "@mantine/core";
import { parsePatchFiles } from "@pierre/diffs";
import { FileDiff } from "@pierre/diffs/react";
import { useDiffOptions } from "./diff-options.ts";

/** Everything "git diff" reports, one file under the other. */
export default function PatchView({ patch }: { patch: string }) {
  const options = useDiffOptions();
  return (
    <Stack>
      {parsePatchFiles(patch)
        .flatMap(({ files }) => files)
        .map((file) => (
          <FileDiff key={file.name} fileDiff={file} options={options} />
        ))}
    </Stack>
  );
}
