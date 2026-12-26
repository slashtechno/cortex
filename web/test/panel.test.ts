// Links in a reply read as workspace files: relative to the task's folder, absolute under /work, and never outside projects, tasks and apps.
import { expect, test } from "bun:test";
import { fileHref, fileOf, fileTarget, linkPart, lineOf, parsePanel, workspacePath } from "../src/lib/panel.ts";
import type { Nodes, Paragraph } from "mdast";
import { linkMentions } from "../src/lib/autoLinks.ts";

const F = "tasks/t_1";

test("a link in a reply resolves to a workspace file, or is left as a web link", () => {
  expect(workspacePath("report.md", F)).toBe("tasks/t_1/report.md");
  expect(workspacePath("./out/chart%20one.png", F)).toBe("tasks/t_1/out/chart one.png");
  expect(workspacePath("../../projects/home/shared/notes.md", F)).toBe("projects/home/shared/notes.md");
  expect(workspacePath("/work/tasks/t_2/a.txt", F)).toBe("tasks/t_2/a.txt");
  expect(workspacePath("projects/web/shared/b.txt", F)).toBe("projects/web/shared/b.txt");
  // A full path of a task, but a folder of the task's own that happens to be named tasks.
  expect([workspacePath("tasks/t_2/b.txt", F), workspacePath("tasks/today.md", F)]).toEqual(["tasks/t_2/b.txt", "tasks/t_1/tasks/today.md"]);
  for (const href of ["https://example.com/a.md", "mailto:a@b.c", "#top", "//cdn.example/x.js", "/etc/passwd", "../../../../x", "%E0%A4%A"]) expect(workspacePath(href, F)).toBeNull();
});

test("the panel parameter names a file or a folder", () => {
  expect(parsePanel("file:tasks/t_1/a.md")).toEqual({ kind: "file", path: "tasks/t_1/a.md" });
  expect(parsePanel("folder:tasks/t_1")).toEqual({ kind: "folder", path: "tasks/t_1" });
  expect(parsePanel("running")).toEqual({ kind: "running" });
  expect(parsePanel("job:j_1")).toBeNull();
  expect(parsePanel(null)).toBeNull();
  expect(parsePanel("file:tasks/t_1/a.py", "L12")).toEqual({ kind: "file", path: "tasks/t_1/a.py", at: "L12" });
  expect(["a.py#L12", "a.py#L3-L9", "a.py#top", "a.py#L0", "a.py"].map((h) => lineOf(linkPart(h)))).toEqual([12, 3, undefined, undefined, undefined]);
  expect(fileTarget(fileHref("tasks/t_1/a.py", "L7"))).toEqual({ path: "tasks/t_1/a.py", at: "L7" });
});

test("a marked link reads back only as a path of a project, task or app, and a malformed one is ignored", () => {
  expect(fileOf(fileHref("tasks/t_1/a b.md"))).toBe("tasks/t_1/a b.md");
  expect(fileOf("https://file.cortex.invalid/%E0%A4%A")).toBeNull();
  expect(fileOf("https://file.cortex.invalid/%2Fetc%2Fpasswd")).toBeNull();
  expect(fileOf("https://file.cortex.invalid/projects%2F..%2F..%2Fx")).toBeNull();
  expect(fileOf("https://example.com/a")).toBeNull();
});

test("a reply's mentions of the task's files link however they are written; an unknown or shared name stays text", () => {
  const folder = "tasks/t_1";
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
    [{ path: `${folder}/app.py`, at: "L12" }, "app.py:12"],
    [{ path: `${folder}/web/index.html`, at: "L3" }, "./web/index.html:3"],
  ]);
  expect(kids.map((k) => ("value" in k ? k.value : "")).join("")).toContain(" see app.py.bak or index.html or notes.md. Done with ");
});
