import { useEffect, useSyncExternalStore } from "react";

export type ThemePref = "system" | "light" | "dark";
const KEY = "theme";
export const THEME_COLORS = { light: "#fafafa", dark: "#141414" } as const;

function readPref(): ThemePref {
  try {
    const v = localStorage.getItem(KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

export function resolveTheme(pref: ThemePref, systemDark: boolean): "light" | "dark" {
  return pref === "system" ? (systemDark ? "dark" : "light") : pref;
}

/** Puts the theme on <html> and the browser chrome colour; the same rule as public/theme.js. */
export function applyTheme(resolved: "light" | "dark") {
  document.documentElement.classList.toggle("dark", resolved === "dark");
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_COLORS[resolved]);
}

// One store for the whole page, so the nav's toggle and the toaster agree.
const listeners = new Set<() => void>();
let pref: ThemePref | null = null;
const current = () => (pref ??= readPref());
const emit = () => listeners.forEach((l) => l());

function subscribe(listener: () => void) {
  listeners.add(listener);
  const mq = matchMedia("(prefers-color-scheme: dark)");
  mq.addEventListener("change", listener);
  return () => {
    listeners.delete(listener);
    mq.removeEventListener("change", listener);
  };
}

const systemDark = () => matchMedia("(prefers-color-scheme: dark)").matches;

export function setThemePref(next: ThemePref) {
  pref = next;
  try {
    if (next === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, next);
  } catch {
    // Private mode: the choice lasts until reload.
  }
  emit();
}

export function useTheme() {
  const p = useSyncExternalStore(subscribe, current, () => "system" as ThemePref);
  const dark = useSyncExternalStore(subscribe, systemDark, () => false);
  const resolved = resolveTheme(p, dark);
  useEffect(() => applyTheme(resolved), [resolved]);
  return { pref: p, resolved, setPref: setThemePref };
}
