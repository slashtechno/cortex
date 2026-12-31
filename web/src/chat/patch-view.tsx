import { Stack, useComputedColorScheme } from "@mantine/core";
import { parsePatchFiles } from "@pierre/diffs";
import { FileDiff } from "@pierre/diffs/react";

/** Everything "git diff" reports, one file under the other. */
export default function PatchView({ patch }: { patch: string }) {
  const themeType = useComputedColorScheme();
  return (
    <Stack>
      {parsePatchFiles(patch)
        .flatMap(({ files }) => files)
        .map((file) => (
          <FileDiff
            key={file.name}
            fileDiff={file}
            options={{ themeType, diffStyle: "unified", overflow: "wrap" }}
          />
        ))}
    </Stack>
  );
}
