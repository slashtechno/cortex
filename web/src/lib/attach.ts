// Files sent with a message: uploaded into the task's folder, then named at the end of the text.
import { ApiError, api } from "./api.ts";
import { numbered } from "./files.ts";

/** The message as the model reads it; names are relative to the task's folder, where its tools run. */
export const withAttached = (text: string, names: string[]) => (names.length ? `${text}\n\nAttached in the working folder: ${names.join(", ")}` : text);

/** Uploads each file, taking the next free numbered name when one is taken, and returns the names used. */
export async function uploadAttached(folder: string, files: File[]): Promise<string[]> {
  const names: string[] = [];
  for (const file of files) {
    for (let n = 1; ; n++) {
      const name = n === 1 ? file.name : numbered(file.name, n);
      try {
        await api.upload(`${folder}/${name}`, file);
        names.push(name);
        break;
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 409) || n >= 50) throw e;
      }
    }
  }
  return names;
}
