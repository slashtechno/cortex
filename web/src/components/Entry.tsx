// One line of the log: a mono label in the margin, content in the column, state on the rail.
import { createContext, useContext, type ReactNode } from "react";
import { cn } from "../lib/cn.ts";
import { markClass, type State } from "./Status.tsx";
import { hm, useZone } from "../lib/time.ts";

/** True around the first entry of a turn's reply, which carries the turn's label. */
export const TurnStart = createContext(false);
const TURN_LABEL = "cortex";
/** The log seq of the message or reply an entry shows, which a /t/<id>#<seq> link scrolls to. */
export const EntrySeq = createContext<number | undefined>(undefined);
/** When the turn's final reply was written, shown beside the turn's label. */
export const TurnTime = createContext<number | undefined>(undefined);

/** A time beside a label: under it in the margin from md, after it on the label's own line below. */
export const Time = ({ at, className }: { at: number; className?: string }) => (
  <time dateTime={new Date(at).toISOString()} className={cn("font-mono text-1 text-ink-3 tabular-nums", className)}>
    {hm(at, useZone())}
  </time>
);

const GAP = { xs: "pb-1", sm: "pb-2", md: "pb-3", lg: "pb-5" } as const;

/** `rail: false` drops the rail and its indent, for the user's own message. `time`: when it was written, under the label in the margin. `gap`: the space below. */
export function Entry({
  label,
  state = "idle",
  rail = true,
  gap = "lg",
  time,
  children,
  className,
}: {
  label?: ReactNode;
  state?: State;
  rail?: boolean;
  gap?: keyof typeof GAP;
  time?: number;
  children: ReactNode;
  className?: string;
}) {
  const starts = useContext(TurnStart) && label === undefined;
  const turnTime = useContext(TurnTime);
  const seq = useContext(EntrySeq);
  const mark = rail && markClass(state);
  const at = starts ? turnTime : time;
  // Phones hide the margin, so a turn's reply and a timed input with a rail repeat label and time on a line of their own.
  const inline = starts ? TURN_LABEL : rail && time !== undefined ? label : null;
  return (
    <div data-seq={seq} className={cn("entry grid grid-cols-[var(--margin)_minmax(0,1fr)] md:grid-cols-[var(--margin)_minmax(0,var(--measure))]", className)}>
      <div className="pt-[3px] pr-3 text-right font-mono text-1 text-ink-3 max-md:invisible">
        {starts ? TURN_LABEL : label}
        {at !== undefined && <Time at={at} className="block" />}
      </div>
      <div className={cn("relative", GAP[gap], rail && "border-l border-rule-strong pl-4")}>
        {mark && (
          <span aria-hidden className={cn("pointer-events-none absolute inset-y-0 -left-px w-0.5 overflow-hidden", mark)}>
            {state === "running" && <span className="run-mark block h-1/4 w-full bg-signal" />}
          </span>
        )}
        {inline && (
          <p className="pb-1 font-mono text-1 text-ink-3 md:hidden">
            {inline}
            {at !== undefined && (
              <>
                {" · "}
                <Time at={at} />
              </>
            )}
          </p>
        )}
        {children}
      </div>
    </div>
  );
}

/** A right-aligned mono measurement such as a time or a token count. */
export const Measure = ({ children }: { children: ReactNode }) => <span className="font-mono text-1 text-ink-3 tabular-nums">{children}</span>;

/** A quiet line where the day changes between messages: "Today", "Yesterday", "Mon 7 Dec". */
export function DayDivider({ label }: { label: string }) {
  return (
    <div className="grid grid-cols-[var(--margin)_minmax(0,1fr)] pb-4 md:grid-cols-[var(--margin)_minmax(0,var(--measure))]">
      <div className="col-start-2 flex items-center gap-3 font-mono text-1 text-ink-3">
        <span>{label}</span>
        <span aria-hidden className="h-px flex-1 bg-rule" />
      </div>
    </div>
  );
}
