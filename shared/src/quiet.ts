// How a scheduled run says it found nothing worth the user's time: the reply it is asked for, and reading it back.

/** The whole reply of such a run: it sends no notification, and its task shows "Nothing to report". */
export const QUIET_REPLY = "NOTHING_TO_REPORT";

const letters = (s: string) => s.replace(/[^a-z]/gi, "").toUpperCase();
/** Lenient about how a small model writes it (backticks, spaces for underscores, a period, case), never about other words. */
export const isQuietReply = (text: string) => letters(text) === letters(QUIET_REPLY);
const TOKEN = new RegExp(`[*\`]*\\b${QUIET_REPLY}\\b[*\`]*\\.?`, "gi");
/** A reply that also has other words shows them, without the token. */
export const withoutQuietToken = (text: string) => text.replace(TOKEN, "").trim();
