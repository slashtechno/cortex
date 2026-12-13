// Files sent with a message: uploaded into the task's folder, then named at the end of the text.
import { ApiError, api } from "./api.ts";
import { numbered } from "./files.ts";
import { queries, settingsQuery } from "./queries.ts";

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

/** Where each file already went, so a retry after a failure uploads nothing twice. */
const uploaded = new WeakMap<File, { folder: string; name: string }>();
/** One request id per exact message, so a retry whose first send got through, response lost, is ignored by the server. */
const requests = new Map<string, string>();

/** Uploads the files into the task's folder and sends the message naming them; images among them reach a vision model. */
export async function sendAttached(taskId: string, folder: string | null, text: string, files: File[]) {
  // Checked before anything uploads; the server checks again.
  const max = files.length ? (await queries.fetchQuery(settingsQuery)).values.attachments : 0;
  if (files.length > max) throw new Error(`A message carries at most ${max} files (Settings, Limits). Remove ${files.length - max}.`);
  const names = folder ? await uploadAttached(folder, files) : [];
  const key = JSON.stringify([taskId, text, names]);
  const requestId = requests.get(key) ?? crypto.randomUUID();
  requests.set(key, requestId);
  await api.send(taskId, withAttached(text, names), requestId, names);
  requests.delete(key);
}

/** Uploads each file once, taking the next free numbered name when one is taken, and returns the names used. */
async function uploadAttached(folder: string, files: File[]): Promise<string[]> {
  const names: string[] = [];
  for (const file of files) {
    const had = uploaded.get(file);
    if (had?.folder === folder) {
      names.push(had.name);
      continue;
    }
    for (let n = 1; ; n++) {
      const name = n === 1 ? file.name : numbered(file.name, n);
      try {
        await api.upload(`${folder}/${name}`, file);
        uploaded.set(file, { folder, name });
        names.push(name);
        break;
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 409) || n >= 50) throw e;
      }
    }
  }
  return names;
}
