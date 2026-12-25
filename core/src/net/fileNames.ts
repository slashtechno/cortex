// The name a file goes by at its source: the server's header, or the end of its address.
import { parse } from "content-disposition";

/** The file name in a Content-Disposition header, or null. */
export function servedName(header: string | null | undefined): string | null {
  try {
    return (header && parse(header).parameters.filename) || null;
  } catch {
    return null;
  }
}

/** The file name an address ends in, or null. */
export function nameIn(address: string): string | null {
  const last = URL.canParse(address) ? new URL(address).pathname.split("/").at(-1) : address.split("/").at(-1);
  try {
    return decodeURIComponent(last ?? "") || null;
  } catch {
    return last || null;
  }
}
