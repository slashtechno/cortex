// Links in a reply read as workspace files: relative to the task's folder, absolute under /work, and never outside projects/.
import { expect, test } from "bun:test";
import { fileHref, fileOf, parsePanel, workspacePath } from "../src/lib/panel.ts";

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
  expect(parsePanel("job:j_1")).toBeNull();
  expect(parsePanel(null)).toBeNull();
});

test("a marked link reads back only as a path under projects/, and a malformed one is ignored", () => {
  expect(fileOf(fileHref("projects/home/t_1/a b.md"))).toBe("projects/home/t_1/a b.md");
  expect(fileOf("https://file.cortex.invalid/%E0%A4%A")).toBeNull();
  expect(fileOf("https://file.cortex.invalid/%2Fetc%2Fpasswd")).toBeNull();
  expect(fileOf("https://file.cortex.invalid/projects%2F..%2F..%2Fx")).toBeNull();
  expect(fileOf("https://example.com/a")).toBeNull();
});
