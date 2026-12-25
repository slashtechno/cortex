// What an installed app does and a page does not: no touch zoom, and a layout that ends at the on-screen keyboard.

// Smaller differences are the browser's own bars.
const KEYBOARD_PX = 120;

/** Phones lay the keyboard over the page, so `--screen` and `--keyboard` (styles.css) follow what is left of it. */
export function fitScreen() {
  // iOS starts a pinch in the middle of a scroll whatever `touch-action` says.
  if (navigator.maxTouchPoints) document.addEventListener("gesturestart", (e) => e.preventDefault());
  const seen = window.visualViewport;
  const root = document.documentElement;
  if (!seen) return;
  const fit = () => {
    // A trackpad zoom shows less of the page at a larger scale; only a keyboard takes room from it.
    const height = seen.height * seen.scale;
    const covered = root.clientHeight - height;
    const open = covered > KEYBOARD_PX;
    root.toggleAttribute("data-keyboard", open);
    if (!open) {
      root.style.removeProperty("--screen");
      root.style.removeProperty("--keyboard");
      return;
    }
    root.style.setProperty("--screen", `${height}px`);
    root.style.setProperty("--keyboard", `${covered}px`);
    // iOS has pushed the page up to show the field, which now has room of its own.
    window.scrollTo(0, 0);
    document.activeElement?.scrollIntoView({ block: "nearest" });
  };
  seen.addEventListener("resize", fit);
}
