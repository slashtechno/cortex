// Links in a reply read as workspace files: relative to the task's folder, absolute under /work, and never outside projects/.
import { expect, test } from "bun:test";
import { fileHref, fileOf, fileTarget, linkLine, parsePanel, workspacePath } from "../src/lib/panel.ts";
import type { Nodes, Paragraph } from "mdast";
import { linkMentions } from "../src/lib/autoLinks.ts";

const F = "projects/home/t_1";

test("a link in a reply resolves to a workspace file, or is left as a web link", () => {
  expect(workspacePath("report.md", F)).toBe("projects/home/t_1/report.md");
  expect(workspacePath("./out/chart%20one.png", F)).toBe("projects/home/t_1/out/chart one.png");
  expect(workspacePath("../shared/notes.md", F)).toBe("projects/home/shared/notes.md");
  expect(workspacePath("/work/projects/web/t_2/a.txt", F)).toBe("projects/web/t_2/a.txt");
  expect(workspacePath("projects/web/shared/b.txt", F)).toBe("projects/web/shared/b.txt");
  for (const href of ["https://example.com/a.md", "mailto:a@b.c", "#top", "//cdn.example/x.js", "/etc/passwd", "../../../../x", "%E0%A4%A"]) expect(workspacePath(href, F)).toBeNull();
});

test("the panel parameter names a file or a folder", () => {
  expect(parsePanel("file:projects/home/t_1/a.md")).toEqual({ kind: "file", path: "projects/home/t_1/a.md" });
  expect(parsePanel("folder:projects/home/t_1")).toEqual({ kind: "folder", path: "projects/home/t_1" });
  expect(parsePanel("running")).toEqual({ kind: "running" });
  expect(parsePanel("job:j_1")).toBeNull();
  expect(parsePanel(null)).toBeNull();
  expect(parsePanel("file:projects/home/t_1/a.py", "12")).toEqual({ kind: "file", path: "projects/home/t_1/a.py", line: 12 });
  expect(parsePanel("file:projects/home/t_1/a.py", "0")).toEqual({ kind: "file", path: "projects/home/t_1/a.py" });
  expect([linkLine("a.py#L12"), linkLine("a.py#L3-L9"), linkLine("a.py#top")]).toEqual([12, 3, undefined]);
  expect(fileTarget(fileHref("projects/home/t_1/a.py", 7))).toEqual({ path: "projects/home/t_1/a.py", line: 7 });
});

test("a marked link reads back only as a path under projects/, and a malformed one is ignored", () => {
  expect(fileOf(fileHref("projects/home/t_1/a b.md"))).toBe("projects/home/t_1/a b.md");
  expect(fileOf("https://file.cortex.invalid/%E0%A4%A")).toBeNull();
  expect(fileOf("https://file.cortex.invalid/%2Fetc%2Fpasswd")).toBeNull();
  expect(fileOf("https://file.cortex.invalid/projects%2F..%2F..%2Fx")).toBeNull();
  expect(fileOf("https://example.com/a")).toBeNull();
});

test("a reply's mentions of the task's files link however they are written; an unknown or shared name stays text", () => {
  const folder = "projects/home/t_1";
  const known = new Set([`${folder}/app.py`, `${folder}/web/index.html`, `${folder}/api/index.html`, `${folder}/data/water.json`]);
  const para: Paragraph = {
    type: "paragraph",
    children: [
      { type: "text", value: "Saved to app.py: and data/water.json, see app.py.bak or index.html or notes.md. Done with app.py:12." },
      { type: "inlineCode", value: "./web/index.html:3" },
      { type: "link", url: "https://x", children: [{ type: "text", value: "app.py" }] },
    ],
  };
  const tree: Nodes = { type: "root", children: [para] };
  linkMentions(tree, folder, known);
  const kids = para.children;
  const linked = kids.flatMap((k) => (k.type === "link" && k.url !== "https://x" ? [[fileTarget(k.url), "value" in k.children[0]! ? k.children[0].value : ""]] : []));
  expect(linked).toEqual([
    [{ path: `${folder}/app.py` }, "app.py"],
    [{ path: `${folder}/data/water.json` }, "data/water.json"],
    [{ path: `${folder}/app.py`, line: 12 }, "app.py:12"],
    [{ path: `${folder}/web/index.html`, line: 3 }, "./web/index.html:3"],
  ]);
  expect(kids.map((k) => ("value" in k ? k.value : "")).join("")).toContain(" see app.py.bak or index.html or notes.md. Done with ");
});
