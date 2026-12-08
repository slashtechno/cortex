// Arrow keys and Enter over a list while focus stays in a text field: the palette's search box and the composer's @ picker.
import { useEffect, useState, type KeyboardEvent } from "react";

/** `reset` changes when the list does, which moves the highlight back to the first row. Returns whether a key was used. */
export function useListNav(count: number, onPick: (i: number) => void, reset: unknown) {
  const [active, setActive] = useState(0);
  useEffect(() => {
    setActive(0);
  }, [reset]);
  const onKey = (e: KeyboardEvent): boolean => {
    if (!count || e.nativeEvent.isComposing) return false;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      setActive((i) => (i + (e.key === "ArrowDown" ? 1 : count - 1)) % count);
    } else if (e.key === "Enter" && !e.shiftKey) {
      onPick(Math.min(active, count - 1));
    } else return false;
    e.preventDefault();
    return true;
  };
  return { active: Math.min(active, Math.max(0, count - 1)), setActive, onKey };
}
