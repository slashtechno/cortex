// Highlighted code and line diffs from @pierre/diffs, themed to the page; loaded only when one is shown.
import { useEffect, useMemo, useRef, type CSSProperties } from "react";
import { File, MultiFileDiff, Virtualizer } from "@pierre/diffs/react";

const THEME = { light: "github-light-high-contrast", dark: "github-dark" } as const;

/** The page's mono type, so code reads as part of the log. */
const LOOK = {
  "--diffs-font-family": "var(--font-mono)",
  "--diffs-header-font-family": "var(--font-sans)",
  "--diffs-font-size": "12px",
  "--diffs-line-height": "19px",
  // A linked line stands out in the app's attention colour.
  "--diffs-bg-selection-override": "var(--signal-wash)",
  "--diffs-bg-selection-number-override": "var(--signal-wash)",
} as CSSProperties;

// The page's sunk paper; the theme sets these inside the shadow root, so only a rule in there wins.
const PAPER = ":host { --diffs-light-bg: var(--paper-sunk); --diffs-dark-bg: var(--paper-sunk); }";

const base = { theme: THEME, themeType: "system", disableFileHeader: true, overflow: "wrap", unsafeCSS: PAPER } as const;

/** Scrolls a line into the middle of the view once the highlighter has drawn it, inside the component's shadow root; `lines` is set only for a tall file. */
function useRevealLine(box: React.RefObject<HTMLDivElement | null>, line: number | undefined, lines: number) {
  useEffect(() => {
    // A line past what the preview holds (a cut file, one since shortened) has nowhere to go.
    if (!line || !box.current || (lines && line > lines)) return;
    const find = () => box.current?.querySelector("diffs-container")?.shadowRoot?.querySelector(`[data-line="${line}"]`);
    // A long file draws only the rows in view: scroll near the line, retried as its height arrives, so the row is drawn.
    const scroller = lines ? (box.current.firstElementChild as HTMLElement | null) : null;
    const reveal = () => {
      const row = find();
      if (!row && scroller) scroller.scrollTop = Math.max(0, ((line - 1) / lines) * scroller.scrollHeight - scroller.clientHeight / 2);
      // Only vertically: a sideways scroll would hide the line numbers, even in a box that clips.
      if (row) row.scrollIntoView({ block: "center", inline: "nearest" });
      if (box.current) box.current.scrollLeft = 0;
      return !!row;
    };
    if (reveal()) return;
    // The rows arrive after highlighting, which runs off the main thread.
    const watch = new MutationObserver(() => reveal() && watch.disconnect());
    watch.observe(box.current, { childList: true, subtree: true });
    const shadow = box.current.querySelector("diffs-container")?.shadowRoot;
    if (shadow) watch.observe(shadow, { childList: true, subtree: true });
    // Once the user scrolls, the view is theirs.
    const release = () => watch.disconnect();
    const inputs = ["wheel", "touchstart", "keydown"] as const;
    for (const t of inputs) scroller?.addEventListener(t, release, { once: true, passive: true });
    return () => {
      watch.disconnect();
      for (const t of inputs) scroller?.removeEventListener(t, release);
    };
  }, [box, line, lines]);
}

/** `tall`: a file too long to draw whole, shown in a box of its own height that draws only the rows in view. */
export default function Highlighted(p: { name: string; text: string; before?: string; numbers?: boolean; line?: number; tall?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const lines = useMemo(() => (p.tall ? p.text.split("\n").length : 0), [p.tall, p.text]);
  useRevealLine(box, p.line, lines);
  const file = (
    <File
      file={{ name: p.name, contents: p.text }}
      selectedLines={p.line ? { start: p.line, end: p.line } : null}
      // Unwrapped, so rows are one height and a linked line's place is known before it is drawn.
      options={{ ...base, disableLineNumbers: p.numbers === false, ...(p.tall ? { overflow: "scroll" } : {}) }}
    />
  );
  return (
    <div ref={box} style={LOOK} className="overflow-hidden rounded-1 border border-rule">
      {p.before === undefined ? (
        p.tall ? (
          <Virtualizer className="h-[70dvh] overflow-auto">{file}</Virtualizer>
        ) : (
          file
        )
      ) : (
        <MultiFileDiff
          oldFile={{ name: p.name, contents: p.before }}
          newFile={{ name: p.name, contents: p.text }}
          options={{ ...base, diffStyle: "unified", disableLineNumbers: p.numbers === false, lineDiffType: "word" }}
        />
      )}
    </div>
  );
}
