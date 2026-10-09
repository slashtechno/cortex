// Runs before first paint so a dark-mode visitor never sees a light flash. Same rule as app/lib/theme.ts.
try {
  var pref = localStorage.getItem("theme");
  var dark = pref === "dark" || (pref !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", dark ? "#141414" : "#fafafa");
} catch (e) {}
