// render_image: shows an image inline. For a local file it reads the bytes
// itself (base64 data URI); for a remote URL it emits an <img> proxied through
// wsrv.nl. The load-bearing properties are (1) it's safe (trust: sandboxed,
// available in every mode), (2) exactly one of path/url must be given, (3) it
// rejects non-http(s) URL schemes so the model can't smuggle a script/data URL
// into the sandboxed iframe, and (4) the URL branch points at the wsrv.nl
// proxy, never the origin directly.
import { expect, test } from "bun:test";
import { writeFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";

const { artifactTools } = await import("../src/tools/artifacts.ts");
const { runWithSession } = await import("../src/run/context.ts");
const { createSession } = await import("../src/db/sessions.ts");
const { getSnapshot } = await import("../src/db/events.ts");
const { resolveInSessionDir } = await import("../src/sessionData/store.ts");

function tool(name: string) {
  const t = artifactTools.find((t) => t.name === name);
  if (!t) throw new Error(`no such tool: ${name}`);
  return t;
}

test("render_image is safe (trust: sandboxed) and registered", () => {
  expect(tool("render_image").trust).toBe("sandboxed");
});

test("requires exactly one of path or url", async () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash" });
  await expect(
    runWithSession(session.id, () => tool("render_image").execute({}))
  ).rejects.toThrow(/exactly one/i);
  await expect(
    runWithSession(session.id, () =>
      tool("render_image").execute({ path: "a.jpg", url: "https://example.com/a.jpg" })
    )
  ).rejects.toThrow(/exactly one/i);
});

test("rejects non-http(s) URL schemes", async () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash" });
  for (const bad of ["javascript:alert(1)", "data:text/html,<script>1</script>", "file:///etc/passwd"]) {
    await expect(
      runWithSession(session.id, () => tool("render_image").execute({ url: bad }))
    ).rejects.toThrow(/http\(s\)/i);
  }
});

test("url branch emits an <img> pointing at the wsrv.nl proxy, not the origin", async () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash" });
  const before = getSnapshot(session.id).length;
  const url = "https://example.com/dorm.jpg";
  const result = (await runWithSession(session.id, () =>
    tool("render_image").execute({ url, title: "Dorm photo" })
  )) as { status: string; url: string };
  expect(result.status).toBe("rendered");
  expect(result.url).toBe(url);

  const events = getSnapshot(session.id).slice(before);
  const artifact = events.find((e) => e.payload.type === "artifact");
  expect(artifact).toBeDefined();
  const content = (artifact!.payload as { content: string }).content;
  expect(content).toContain(`src="https://wsrv.nl/?url=${encodeURIComponent(url)}&w=1200"`);
  expect(content).not.toContain("example.com/dorm.jpg");
  expect(content).toContain("<img");
});

test("path branch reads a local session file and base64-embeds it", async () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash" });
  // A 1x1 transparent PNG.
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC",
    "base64"
  );
  await mkdir(dirname(resolveInSessionDir(session.id, "pixel.png")), { recursive: true });
  await writeFile(resolveInSessionDir(session.id, "pixel.png"), png);

  const before = getSnapshot(session.id).length;
  const result = (await runWithSession(session.id, () =>
    tool("render_image").execute({ path: "pixel.png", title: "Pixel" })
  )) as { status: string; path: string };
  expect(result.status).toBe("rendered");
  expect(result.path).toBe("pixel.png");

  const events = getSnapshot(session.id).slice(before);
  const artifact = events.find((e) => e.payload.type === "artifact");
  expect(artifact).toBeDefined();
  const content = (artifact!.payload as { content: string }).content;
  expect(content).toContain(`src="data:image/png;base64,${png.toString("base64")}"`);
  expect(content).toContain("<img");
});
