# Conventions

Rules this codebase follows. Each is checked in review.

| Area | Rule |
|---|---|
| Layout | Source mirrors folders by responsibility: `runtime/`, `box/`, `policy/`, `secrets/`, `workspace/`, `projects/`, `routes/`, `db/`, `mcp/`, `scheduler/`. Tests in `app/test/` mirror `app/src/`. Web feature code lives in `web/app/features/<feature>/`; `web/app/routes/` files only compose. |
| Runtime boundary | Only `app/src/runtime/<adapter>/` imports a runtime package. The web reads `ChatView`, never a runtime's entries. |
| File size | A file you cannot summarize in one sentence is split by responsibility. |
| Helpers | Extract when logic repeats or naming it reads better. Check for an existing helper first (`app/src/lib/`, `web/app/lib/`, `web/app/components/`). |
| Web UI | Use the shared primitives (`Pill`, `Callout`, `SegmentedControl`, `SettingSwitch`, `EmptyState`, `ConfirmDialog`, `PageShell`) instead of copying class blocks. Icons come from lucide-react. Colors are the tokens in `web/app/app.css`. Every screen works at 390 px width. |
| UI copy | States what a thing is or does, never why it was designed that way, and never points at source. |
| Errors | No broad catch or `|| null` default without a one-line reason. A failed request keeps the user's input and shows the error. |
| Names | One name per concept. The app name comes from `web/app/lib/appName.ts`. |
| Comments | Explain a non-obvious why in one to three lines. No history, plan citations or restating the code. |
| Docs | One job per file (see the README Docs table). Generated reference: `bun run docs:gen`; `bun run docs:check` fails when it is stale. |
| Migrations | Every migration has a working down step. |
| Tests | One command runs everything: `bun test` from the repo root. Tests that call a live model or Ollama (`*.live.test.ts`) skip themselves when it is unavailable; `bun run test:offline` skips the live folder. Fake the runtime and box with `app/test/helpers/fakeRuntime.ts`. |
| Auth | Public routes and authed routes are separate routers in `app/src/index.ts`; a new route is authed unless added to a public router. |
| Paths | A path that comes from a request or from the agent is resolved against a base folder and rejected if it leaves it (`cleanPath` in `routes/files.ts`); file access goes through the box port. |
| Dependencies | Pin exactly. Prefer a maintained library over a hand-rolled helper whenever the task has edge cases (parsing, escaping, headers, slugs, atomic writes); size only matters if egregious. |
