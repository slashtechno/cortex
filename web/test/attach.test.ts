import { afterEach, beforeEach, expect, test } from "bun:test";
import { RECOMMENDED_LIMITS } from "@cortex/shared";
import { ApiError, api } from "../src/lib/api.ts";
import { sendAttached, splitAttached, withAttached } from "../src/lib/attach.ts";

test("a message names its attached files after the text, and is unchanged without any", () => {
  expect(withAttached("Summarize these", ["a.pdf", "notes (2).md"])).toBe("Summarize these\n\nAttached in the working folder: a.pdf, notes (2).md");
  expect(withAttached("Hello", [])).toBe("Hello");
});

test("a shown message splits back into its text and attached names", () => {
  expect(splitAttached(withAttached("Summarize these", ["a.pdf", "notes (2).md"]))).toEqual({ text: "Summarize these", names: ["a.pdf", "notes (2).md"] });
  expect(splitAttached(withAttached("", ["a.pdf"]))).toEqual({ text: "", names: ["a.pdf"] });
  expect(splitAttached("Hello")).toEqual({ text: "Hello", names: [] });
  // Only a trailing list counts; the sentence quoted mid-message stays text.
  expect(splitAttached("x\n\nAttached in the working folder: a.pdf\nmore")).toEqual({ text: "x\n\nAttached in the working folder: a.pdf\nmore", names: [] });
});

const real = { upload: api.upload, send: api.send, settings: api.settings };
afterEach(() => Object.assign(api, real));
beforeEach(() => {
  api.settings = (async () => ({ values: RECOMMENDED_LIMITS, bounds: {} })) as unknown as typeof api.settings;
});

test("a retry after a failed send uploads nothing again and reuses the request id, but an edited message gets a new one", async () => {
  const uploads: string[] = [];
  const sends: { text: string; id: string }[] = [];
  let failSend = true;
  api.upload = (async (path: string) => (uploads.push(path), { path, size: 1, created: true })) as typeof api.upload;
  api.send = (async (_t: string, text: string, id: string) => {
    sends.push({ text, id });
    if (failSend) throw new ApiError("Cortex is unreachable.");
  }) as typeof api.send;
  const files = [new File(["a"], "a.pdf"), new File(["b"], "b.pdf")];

  await expect(sendAttached("t1", "projects/home/t1", "read these", files)).rejects.toThrow("unreachable");
  failSend = false;
  await sendAttached("t1", "projects/home/t1", "read these", files);
  expect(uploads).toEqual(["projects/home/t1/a.pdf", "projects/home/t1/b.pdf"]);
  expect(sends[1]?.id).toBe(sends[0]!.id);

  // The next message is a different one: a new id, and new files upload.
  await sendAttached("t1", "projects/home/t1", "read these", [new File(["c"], "c.pdf")]);
  expect(sends[2]?.id).not.toBe(sends[0]!.id);
  expect(uploads).toHaveLength(3);
});

test("an edited message after a failed send is a new request, so the server does not drop it", async () => {
  const ids: string[] = [];
  let fail = true;
  api.send = (async (_t: string, _text: string, id: string) => {
    ids.push(id);
    if (fail) throw new ApiError("no");
  }) as typeof api.send;
  await expect(sendAttached("t2", null, "first", [])).rejects.toThrow();
  await expect(sendAttached("t2", null, "first, edited", [])).rejects.toThrow();
  fail = false;
  await sendAttached("t2", null, "first, edited", []);
  expect(ids[0]).not.toBe(ids[1]);
  expect(ids[2]).toBe(ids[1]);
});

test("a name already taken is numbered, and the numbered name is what a retry reuses", async () => {
  const uploads: string[] = [];
  const sent: string[][] = [];
  let failSend = true;
  api.upload = (async (path: string) => {
    uploads.push(path);
    if (path.endsWith("/a.pdf")) throw new ApiError("exists", 409);
    return { path, size: 1, created: true };
  }) as typeof api.upload;
  api.send = (async (_t: string, _text: string, _id: string, names: string[]) => {
    sent.push(names);
    if (failSend) throw new ApiError("no");
  }) as typeof api.send;
  const files = [new File(["a"], "a.pdf")];
  await expect(sendAttached("t3", "f", "x", files)).rejects.toThrow();
  failSend = false;
  await sendAttached("t3", "f", "x", files);
  expect(uploads).toEqual(["f/a.pdf", "f/a (2).pdf"]);
  expect(sent).toEqual([["a (2).pdf"], ["a (2).pdf"]]);
});

test("more files than a message can carry are refused before any upload", async () => {
  let uploads = 0;
  api.upload = (async (path: string) => (uploads++, { path, size: 1, created: true })) as typeof api.upload;
  const files = Array.from({ length: 51 }, (_, i) => new File(["x"], `f${i}.txt`));
  await expect(sendAttached("t4", "f", "x", files)).rejects.toThrow("at most 50 files (Settings, Limits). Remove 1.");
  expect(uploads).toBe(0);
});
