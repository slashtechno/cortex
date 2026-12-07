// Pages a stream of UTF-8 bytes by lines without holding more than one page: the box and its test double share it.

export type LinePage = {
  /** The lines of the page, from line `offset`. */
  lines: string[];
  /** Every line in the stream, counting each piece of a wrapped line. */
  total: number;
  /** A line longer than a page was cut into pieces. */
  wrapped: boolean;
};

export type LinePageOptions = {
  /** First line to return, from 1. */
  offset: number;
  /** Most lines in the page. */
  limit: number;
  /** Most bytes in the page, newlines included; a page always holds one line. */
  maxBytes: number;
  /** The length of each piece of a line longer than `maxBytes`. */
  wrapBytes: number;
};

// A piece never ends inside a character: step back over UTF-8 continuation bytes.
function cut(b: Uint8Array, at: number): number {
  let i = at;
  while (i > at - 4 && i > 0 && (b[i]! & 0xc0) === 0x80) i--;
  return i > 0 && (b[i]! & 0xc0) !== 0x80 ? i : at;
}

export async function pageLines(chunks: AsyncIterable<Uint8Array>, o: LinePageOptions): Promise<LinePage> {
  const wrapBytes = Math.max(4, Math.min(o.wrapBytes, o.maxBytes));
  const decoder = new TextDecoder();
  const lines: string[] = [];
  let total = 0;
  let used = 0;
  let full = false;
  let wrapped = false;
  // The unfinished line; `long` once it is past a page and its pieces are being counted.
  let rest: Uint8Array = new Uint8Array(0);
  let long = false;

  const emit = (line: Uint8Array) => {
    total++;
    if (total < o.offset || full) return;
    if (lines.length >= o.limit || (lines.length > 0 && used + line.length + 1 > o.maxBytes)) {
      full = true;
      return;
    }
    lines.push(decoder.decode(line));
    used += line.length + 1;
  };
  /** Emits whole pieces from the front of a long line and returns what is left, never empty. */
  const pieces = (line: Uint8Array): Uint8Array => {
    wrapped = true;
    let l = line;
    while (l.length > wrapBytes) {
      const n = cut(l, wrapBytes);
      emit(l.subarray(0, n));
      l = l.subarray(n);
    }
    return l;
  };
  const end = (line: Uint8Array) => {
    emit(long || line.length > o.maxBytes ? pieces(line) : line);
    long = false;
  };

  for await (const chunk of chunks) {
    let data = chunk;
    if (rest.length) {
      data = new Uint8Array(rest.length + chunk.length);
      data.set(rest);
      data.set(chunk, rest.length);
    }
    let pos = 0;
    for (let nl = data.indexOf(10, pos); nl >= 0; nl = data.indexOf(10, pos)) {
      end(data.subarray(pos, nl));
      pos = nl + 1;
    }
    let tail = data.subarray(pos);
    if (long || tail.length > o.maxBytes) {
      long = true;
      tail = pieces(tail);
    }
    rest = tail.slice();
  }
  if (long || rest.length) end(rest);
  return { lines, total, wrapped };
}
