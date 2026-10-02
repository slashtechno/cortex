# ICS Calendar

Use this when the user wants their upcoming calendar events — e.g. "what's on my calendar this week" — or as a data source to feed into a summary or email. Fetches and parses an ICS feed (Google Calendar's "Secret address in iCal format" works well).

## How to use it

Call `calendar_events` with an optional `icsUrl` and `daysAhead` (default 3). It returns events from today through the next N days, sorted by start time, each with:
- `summary` — event title
- `start` — start date (Date)
- `end` — end date, or `null` if the feed has none
- `allDay` — whether it's an all-day event
- `location` — optional location

## Recurring events

The parser **expands recurring events** (RRULE) into their individual occurrences within the requested window. It honors:
- `FREQ=WEEKLY` with `BYDAY` (e.g. `BYDAY=MO,WE,FR`), `INTERVAL`, `UNTIL`, and `COUNT`
- `FREQ=DAILY` with `INTERVAL`, `UNTIL`, `COUNT`
- `FREQ=MONTHLY` with `BYMONTHDAY` (negative values count from the month's end), `BYDAY` (e.g. `3TU`, `-1FR`), `INTERVAL`, `UNTIL`, `COUNT`
- `FREQ=YEARLY` on DTSTART's month and day, with `INTERVAL`, `UNTIL`, `COUNT` (e.g. birthdays)
- Edited or moved single occurrences (`RECURRENCE-ID`) replace the original occurrence
- `EXDATE` exclusions

So a weekly class or meeting set to repeat in Google Calendar will show up on each of its actual dates, not just the first occurrence.

## Optional secrets (Vault)

- `CALENDAR_ICS_URL` — the calendar's ICS feed URL (Google Calendar → Settings → the calendar → "Secret address in iCal format"). If set, `calendar_events` uses it automatically; otherwise pass `icsUrl` per call. If neither is set, the tool returns `null`.

## Notes

- Pair it with `deliver_email_to_self` (or any delivery tool) to compose and deliver a calendar summary.
- Times with a `TZID` are converted to UTC. Floating times with no `TZID` are treated as UTC. An unrecognised `TZID` is also treated as UTC.
