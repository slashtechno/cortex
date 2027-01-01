// Shows the user where an agent works: the edge of the page glows, with a ring around what it uses. They fade by
// themselves. They stand beside the body, where agents do not read, and let every click through.
let marks: HTMLElement[] = [];

export function mark(element?: HTMLElement) {
  for (const old of marks) old.remove();
  marks = [draw({ inset: "0", boxShadow: "inset 0 0 0 2px #8da4ef, inset 0 0 28px #8da4efaa" })];
  if (!element) return;
  const { left, top, width, height } = element.getBoundingClientRect();
  const place = { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` };
  marks.push(draw({ ...place, borderRadius: "6px", boxShadow: "0 0 0 3px #8da4ef, 0 0 14px 4px #8da4efaa" }));
}

function draw(style: Partial<CSSStyleDeclaration>) {
  const drawn = document.createElement("div");
  drawn.ariaHidden = "true";
  const always = { all: "initial", position: "fixed", zIndex: "2147483647", pointerEvents: "none" };
  Object.assign(drawn.style, always, style);
  document.documentElement.append(drawn);
  const fade = drawn.animate([{ opacity: 1 }, { opacity: 1, offset: 0.6 }, { opacity: 0 }], 3000);
  fade.onfinish = () => drawn.remove();
  return drawn;
}
