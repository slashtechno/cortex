// How much of a long text is kept where only its start is needed.

/** The start of an error's text, kept in a message or a row: an error body can be a whole HTML page. */
export const ERROR_CHARS = 300;
export const errorExcerpt = (text: string) => text.trim().slice(0, ERROR_CHARS);

/** Characters of one message a background model reads (a title, a summary): enough to say what it holds, short enough that a long history still fits. */
export const EXCERPT_CHARS = 4000;
