// An event as its row holds it.
import type { EventType, TaskEvent } from "@cortex/shared";

export type EventRow = { seq: number; type: EventType; data: string; at: number };

export const toEvent = (r: EventRow) => ({ seq: r.seq, type: r.type, data: JSON.parse(r.data), at: r.at }) as TaskEvent;
