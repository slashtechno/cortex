// Inlined attachment text: the truncation notice, and a PDF's text extracted once and cached beside the upload.
import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { makeSession } from "../helpers/fixtures.ts";
import { mockSrcModule } from "../helpers/mockModule.ts";

let extractions = 0;
let nextText: string | Error = "";
await mockSrcModule("attachments/pdf.ts", () => ({
  extractPdfText: async () => {
    extractions++;
    if (nextText instanceof Error) throw nextText;
    return nextText;
  },
}));

const { buildMessageContent, saveUpload } = await import("../../src/attachments/attachments.ts");
const { confineInSessionDir } = await import("../../src/sessionData/store.ts");

async function inlined(sessionId: string, file: string, data: string) {
  const meta = await saveUpload(sessionId, file, new TextEncoder().encode(data));
  const blocks = (await buildMessageContent(sessionId, "", [meta], false)) as { type: string; text: string }[];
  return { meta, text: blocks[0]!.text };
}

test("a long PDF is cut with a notice naming the cached full text, extracted only once", async () => {
  const s = makeSession();
  extractions = 0;
  nextText = "x".repeat(20_000);
  const first = await inlined(s.id, "paper.pdf", "%PDF");
  expect(first.text).toContain("first 8000 of 20000 characters");
  expect(first.text).toContain(`${first.meta.relPath}.txt`);
  expect(first.text).toContain("session_files_export");
  expect(await readFile(await confineInSessionDir(s.id, `${first.meta.relPath}.txt`), "utf-8")).toHaveLength(20_000);

  const again = (await buildMessageContent(s.id, "", [first.meta], false)) as { text: string }[];
  expect(again[0]!.text).toBe(first.text);
  expect(extractions).toBe(1);
});

test("a short PDF is inlined whole, with no notice", async () => {
  const s = makeSession();
  nextText = "short text";
  expect((await inlined(s.id, "memo.pdf", "%PDF")).text).toBe("[Contents of memo.pdf]\nshort text");
});

test("a PDF with no text layer says so", async () => {
  const s = makeSession();
  nextText = "  \n";
  expect((await inlined(s.id, "scan.pdf", "%PDF")).text).toContain("no text could be extracted");
});

test("a failed extraction is reported and not cached, so the next turn tries again", async () => {
  const s = makeSession();
  extractions = 0;
  nextText = new Error("pdftotext failed");
  const meta = await saveUpload(s.id, "bad.pdf", new TextEncoder().encode("%PDF"));
  const failed = (await buildMessageContent(s.id, "", [meta], false)) as { text: string }[];
  expect(failed[0]!.text).toContain("Could not extract text from PDF: pdftotext failed");

  nextText = "recovered";
  const ok = (await buildMessageContent(s.id, "", [meta], false)) as { text: string }[];
  expect(ok[0]!.text).toContain("recovered");
  expect(extractions).toBe(2);
});

test("a long text file is cut with a notice naming the upload itself", async () => {
  const s = makeSession();
  const { meta, text } = await inlined(s.id, "log.txt", "y".repeat(9_000));
  expect(text).toContain("first 8000 of 9000 characters");
  expect(text).toContain(meta.relPath);
});
