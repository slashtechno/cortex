import { create as contentDisposition } from "content-disposition";

/** The Content-Disposition of a download saved as `name`, such as a task's title. Slashes go first: the library keeps only what follows the last one. */
export const attachment = (name: string) => contentDisposition(name.replace(/[\\/]/g, "-"));
