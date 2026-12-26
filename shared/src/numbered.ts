/** The nth candidate for a free name: "a/report (2).pdf"; a dotfile such as .bashrc keeps its whole name before the number. */
export function numbered(path: string, n: number): string {
  if (n === 1) return path;
  const dot = path.lastIndexOf(".");
  const end = dot > path.lastIndexOf("/") + 1 ? dot : path.length;
  return `${path.slice(0, end)} (${n})${path.slice(end)}`;
}
