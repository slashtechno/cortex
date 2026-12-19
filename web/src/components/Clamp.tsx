// Text cut to a few lines, with Show more only when it overflows, so the rest is a tap away on touch and keyboard too.
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

/** `clip`: a `hidden` box stays scrollable, by find-in-page among others. */
export const clampStyle = (lines: number): CSSProperties => ({ display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: lines, overflow: "clip" });

export function Clamp({ lines, children, className }: { lines: number; children: ReactNode; className?: string }) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [over, setOver] = useState(false);
  const measure = () => {
    const el = ref.current;
    if (el && !open) setOver(el.scrollHeight > el.clientHeight + 1);
  };
  // A clamped box keeps its size when its text changes, so each render measures too.
  useLayoutEffect(measure);
  useEffect(() => {
    if (open || !ref.current) return;
    const ro = new ResizeObserver(measure);
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, [open]);
  return (
    <div className="min-w-0">
      <div ref={ref} id={id} className={className} style={open ? undefined : clampStyle(lines)}>
        {children}
      </div>
      {(over || open) && (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
          className="press mt-0.5 rounded-1 text-2 pointer-coarse:min-h-8 text-ink-2 underline underline-offset-2"
        >
          {open ? "Show less" : "Show more"}
        </button>
      )}
    </div>
  );
}
