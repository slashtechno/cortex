import { Text } from "@mantine/core";
import type { Reports } from "../../../server/engines/engine.ts";

const short = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 0 });

/** How much the agent has to keep in mind, in tokens. It is the agent's own count, and nothing depends on it. */
export const ContextUsed = ({ used, size, cost }: Reports["context"]) => (
  <Text size="xs" c="dimmed" ta="right" px="xs" pb={6}>
    Context: {short.format(used)} of {short.format(size)}
    {cost && cost.amount > 0 && `, ${cost.amount.toFixed(2)} ${cost.currency}`}
  </Text>
);
