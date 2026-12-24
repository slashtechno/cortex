# Roadmap

What to build next, and which flow it serves. Not a changelog: git is the changelog.

## How this file is organised (keep it this way)

1. **Three lists only: Now, Next, Later**, plus *Not doing*. No list per feature area.
2. **Size caps.** Now: at most 3 items. Next: at most 5. Later: at most 10. Not doing: at most 10. A full list means something moves or goes.
3. **One item is a heading and at most 4 lines**: *What* the user gets, *Why*, *Touches* (the code areas) and, in Later, *When* (what would make it worth building). Detail goes in `docs/` once it ships.
4. **Order is priority.** Items move up: Later, Next, Now.
5. **When an item ships, delete it** in the same commit and document the result in `docs/`. No done marks, dates or history.
6. **Only what the user agreed to goes in.** Small adjacent work belongs in the current change, and a bug is fixed, not listed.

## Now

Nothing.

## Next

### Extension on the Chrome Web Store

- **What:** install with one click, and updates arrive by themselves. The download stays as a fallback.
- **Why:** a sideloaded extension needs developer mode, and a new download for each update.
- **Touches:** `extension/`, a privacy policy page, listing text and images; `LINK_VERSION` must first accept the previous version, since the store may update before core does.

## Later

### MCP sign-in with a shared client file (CIMD)

- **What:** one public Client ID Metadata Document, hosted by the project, signs any Cortex in to servers without DCR, private ones included. A hosted page sends the user back to their own Cortex.
- **Why:** the MCP spec deprecates DCR. A file served by each Cortex would leave out those on a tailnet or behind a sign-in proxy.
- **Touches:** `core/src/adapters/mcp/`, a static site. The page must show where it sends the user and ask first, or an attacker could have a sign-in forwarded to them; the shared callback needs a check of which server answered (`iss`), which the callback per connection gives today.
- **When:** a server people use offers CIMD and not DCR. Order then: the user's client ID, CIMD, DCR, ask.

### Extension safety test in CI

- **What:** the test that loads the extension in Chromium, and checks that a task stays on allowed sites, runs on its own.
- **Why:** it is run by hand today, so a change could break the site boundary unnoticed.
- **Touches:** `core/test/live/userBrowser.test.ts`, `.github/workflows/`.
- **When:** the extension starts changing often, or before it goes on the Chrome Web Store.

## Not doing

- Removing DCR: most large MCP servers still depend on it.
