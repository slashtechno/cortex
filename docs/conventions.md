# Conventions

Rules this codebase follows. Each is checked in review.

| Area | Rule |
|---|---|
| Layout | Source mirrors folders by responsibility: `run/`, `routes/`, `db/`, `mcp/`, `sandbox/`. Tests in `app/test/` mirror `app/src/`. Web feature code lives in `web/app/features/<feature>/`; `web/app/routes/` files only compose. |
| File size | A file you cannot summarize in one sentence is split by responsibility. |
| Helpers | Extract when logic repeats or naming it reads better. Check for an existing helper first (`app/src/lib/`, `web/app/lib/`, `web/app/components/`). |
| Web UI | Use the shared primitives (`Notice`, `IconButton`, `ToggleChip`, `Field`, `PanelList`, `RowAction`) instead of copying class blocks. Icons come from lucide-react. Every screen works at 390px width. |
| Errors | No broad catch or `|| null` default without a one-line reason. A failed request keeps the user's input and shows the error. |
| Names | One name per concept. The app name comes from `web/app/lib/appName.ts`. |
| Comments | Explain a non-obvious why in one to three lines. No history, plan citations or restating the code. |
| Docs | One job per file (see the README Docs table). Generated reference: `bun run docs:gen`; `bun run docs:check` fails when it is stale. |
| Migrations | Every migration has a working down step. |
| Tests | One command runs everything: `bun test` from the repo root. Tests that call a live model, the network or Docker live in `app/test/live/`; `bun run test:offline` skips them. Mock modules through `app/test/helpers/mockModule.ts`. |
| Auth | Public routes and authed routes are separate routers in `app/src/index.ts`; a new route is authed unless added to a public router. |
| Paths | Any path derived from sandbox-writable data goes through `app/src/lib/confine.ts`. |
