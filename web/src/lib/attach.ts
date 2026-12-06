// Files sent with a message: uploaded into the task's folder, then named at the end of the text.
import { ApiError, api } from "./api.ts";
import { numbered } from "./files.ts";

/** The message as the model reads it; names are relative to the task's folder, where its tools run. */
const ATTACHED = "\n\nAttached in the working folder: ";
export const withAttached = (text: string, names: string[]) => (names.length ? `${text}${ATTACHED}${names.join(", ")}` : text);

/** The reverse, for display: the text as typed and the names, which show as chips. */
export function splitAttached(message: string): { text: string; names: string[] } {
  // A message of files alone reaches the server trimmed.
  if (message.startsWith(ATTACHED.trimStart())) message = `\n\n${message}`;
  const at = message.lastIndexOf(ATTACHED);
  const list = at < 0 ? "" : message.slice(at + ATTACHED.length);
  if (!list || list.includes("\n")) return { text: message, names: [] };
  return { text: message.slice(0, at), names: list.split(", ") };
}

/** Uploads the files into the task's folder and sends the message naming them; images among them reach a vision model. */
export async function sendAttached(taskId: string, folder: string | null, text: string, files: File[]) {
  const names = folder ? await uploadAttached(folder, files) : [];
  await api.send(taskId, withAttached(text, names), crypto.randomUUID(), names);
}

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
