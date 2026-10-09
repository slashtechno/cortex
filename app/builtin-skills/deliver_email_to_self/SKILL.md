# Deliver Email to Self

Use this when the user wants a message delivered into their own inbox, such as a summary, digest or reminder. It writes the message into their mailbox via IMAP APPEND, with no SMTP, SPF, DKIM or DMARC involved.

The message is delivered **unread** and searchable in the user's own inbox. It is NOT email delivery to third parties.

## How to use it

Run the script with bash, naming the secrets it needs, and pass the message as JSON on stdin:

```bash
bun /workspace/skills/deliver_email_to_self/run.ts <<'JSON'
{ "subject": "Daily Briefing", "elements": [ { "type": "heading-one", "content": "Today" } ] }
JSON
```

Call bash with `secrets: ["IMAP_USER", "IMAP_PASS"]`, plus `"IMAP_HOST"` and `"IMAP_PORT"` when the user set them. The script renders the blocks into both a plain-text body and an HTML body (multipart/alternative), so you never hand it raw text or HTML.

## Elements format

Each element is `{ type, content?, attributes? }`:

- `type` (string, required): `heading-one` | `heading-two` | `heading-three` | `text` | `bullet` | `numbered` | `newline` | `divider`
- `content` (string, optional): the text for headings, text blocks, and list items.
- `attributes` (optional): array of `[name, value]` pairs for inline formatting on `text` and list items. Supported: `["bold", "true"]`, `["italic", "true"]`, `["code", "true"]`, `["strikethrough", "true"]`, `["link", "https://..."]`. Only `http:`, `https:` and `mailto:` links are rendered as links; any other link value is ignored.

Consecutive `bullet` / `numbered` items are grouped into one list.

### Example

```json
{
  "subject": "Daily Briefing",
  elements: [
    { type: "heading-one", content: "Today's Forecast" },
    { type: "bullet", content: "☀️ High 72°F / Low 58°F" },
    { type: "bullet", content: "🌧️ 10% chance of rain" },
    { type: "newline" },
    { type: "heading-two", content: "Upcoming" },
    { type: "text", content: "Team sync at 10:00 AM", attributes: [["bold", "true"]] },
    { type: "text", content: "Read the agenda", attributes: [["link", "https://example.com/agenda"]] },
  ],
}
```

For pretty emails: keep it minimal, put emojis in the `content`/`subject` yourself, and use `newline` to separate sections.

## Required secrets (Vault)

- `IMAP_USER` — the user's email address
- `IMAP_PASS` — for Gmail, an **app password** (a regular password won't work). Gmail: enable IMAP in settings, turn on 2-Step Verification, then create an App Password.

Optional secrets, for a provider other than Gmail:

- `IMAP_HOST` — default `imap.gmail.com`
- `IMAP_PORT` — default `993`

The connection uses implicit TLS; STARTTLS is not supported.

## Notes

- If `IMAP_USER` or `IMAP_PASS` is missing, the script exits with an error saying to add them in the Vault and switch them on for commands.
- If the server refuses the message (full mailbox, unknown `mailbox` label), the tool fails with the server's reply.
- Non-ASCII subjects (emoji, accents) are encoded for email headers automatically.
- Pair it with a data-fetching skill (weather, calendar, news) to compose and deliver a summary.
