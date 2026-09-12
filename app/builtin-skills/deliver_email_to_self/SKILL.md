# Deliver Email to Self

Use this when the user wants to deliver a message straight into their own Gmail inbox — e.g. a summary, digest, reminder, or any composed email — without going through SMTP. It writes the message directly into their mailbox via IMAP APPEND, so there's no SPF/DKIM/DMARC to worry about.

The message is delivered **unread** and searchable in the user's own inbox. It is NOT email delivery to third parties.

## How to use it

Call `deliver_email_to_self` with a `subject` and an `elements` array describing the body as a list of blocks. The tool renders the blocks into both a plain-text body and an HTML body (multipart/alternative) automatically, so you never hand it raw text/html.

## Elements format

Each element is `{ type, content?, attributes? }`:

- `type` (string, required): `heading-one` | `heading-two` | `heading-three` | `text` | `bullet` | `numbered` | `newline` | `divider`
- `content` (string, optional): the text for headings, text blocks, and list items.
- `attributes` (optional): array of `[name, value]` pairs for inline formatting on `text` and list items. Supported: `["bold", "true"]`, `["italic", "true"]`, `["code", "true"]`, `["strikethrough", "true"]`, `["link", "https://..."]`.

Consecutive `bullet` / `numbered` items are grouped into a single `<ul>` / `<ol>` in HTML.

### Example

```ts
{
  subject: "🌤️ Daily Briefing",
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

- `IMAP_USER` — the user's Gmail address
- `IMAP_PASS` — a Gmail **app password** (a regular password won't work). Gmail: enable IMAP in settings, turn on 2-Step Verification, then create an App Password.

Connects to Gmail (`imap.gmail.com`, port 993, TLS).

## Notes

- If the required secrets are missing, the tool returns a clear error telling the user to add them in Vault.
- This is a general-purpose delivery primitive — pair it with any data-fetching skill (weather, calendar, news, etc.) to compose and deliver a summary.
