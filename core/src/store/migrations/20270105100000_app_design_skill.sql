-- migrate:up
-- A skill Cortex offers once: no task reads it before the user keeps it, and a deleted one stays gone.
INSERT OR IGNORE INTO skill_suggestions (name, home_id, text, created_at) VALUES ('app-design', 'home', '---
name: app-design
description: How an app, dashboard or web page should look and be laid out. Read before building one or changing how it looks.
---

# App design

What the user asks for comes first, then the design the project already has. Use this for the rest.

## Content
- Decide what people come to do, and open on that. Show the details they need to decide or act, such as size, date, amount or who has it, and leave out the rest.
- Say each thing once.
- Put what needs attention first, and mark only that with color.
- Copy is short and literal: no slogans, and no text that explains the interface or repeats a heading.

## Layout
- A set of similar things is a list or a table. Use cards only when each has a picture or is a different kind of thing.
- Line things up: columns keep the same edges and widths from row to row, and items in a row share one center line.
- Use one spacing scale (4, 8, 12, 16, 24, 32 px): less space inside a group than between groups.
- Lay the phone out on purpose: main text and action on the first line, details under the text, targets at least 44 px tall.

## Look
- System font for a tool. Two or three sizes and two weights; what a person scans for is the strongest text in its row.
- Neutral background and greys, one accent for the main action and the selected item. Follow the system''s light and dark mode with `color-scheme` and `prefers-color-scheme`.
- The main action is filled, others are outlined or plain text. Hover, focus, disabled, empty and error states all exist.
- A page that presents something, such as a shop or an event, may have more character: one strong choice, a photo or large type, with the rest quiet.

## Leave out
Grids of identical rounded cards, small spaced-out capitals, cream with serif headings, gradients, a badge on every item, a row of big totals, emoji as icons.

## Finish
Check the result on a phone and a laptop, light and dark, fix what is off, and stop.
', CAST(unixepoch('subsec') * 1000 AS INTEGER));
-- migrate:down
DELETE FROM skill_suggestions WHERE name = 'app-design' AND source_task_id IS NULL;
