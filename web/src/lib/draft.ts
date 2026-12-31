import { useLocalStorage } from "@mantine/hooks";

/** Text being written, which outlives a reload, a crash and going to another page. */
export const useDraft = (key: string) =>
  useLocalStorage({ key: `draft/${key}`, defaultValue: "", getInitialValueInEffect: false });
