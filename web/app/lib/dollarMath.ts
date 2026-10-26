// Models write $x$ despite being told $$: promote it to $$x$$ with Pandoc's rule (no space inside the delimiters, no digit right after the closing $), so "$5 and $6" stays text.
const CODE = /(`{3,}[\s\S]*?(?:`{3,}|$)|~{3,}[\s\S]*?(?:~{3,}|$)|`[^`\n]*`)/;
const SINGLE = /(?<![\\$])\$(?![\s$])((?:[^$\n\\]|\\.)+?)(?<![\s\\])\$(?![\d$])/g;

export function promoteSingleDollarMath(src: string): string {
  if (!src.includes("$")) return src;
  return src
    .split(CODE)
    .map((part, i) => (i % 2 ? part : part.replace(SINGLE, "$$$$$1$$$$")))
    .join("");
}
