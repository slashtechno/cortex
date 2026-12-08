// The start of an error's text, kept in a message or a row: an error body can be a whole HTML page.

export const ERROR_CHARS = 300;
export const errorExcerpt = (text: string) => text.trim().slice(0, ERROR_CHARS);
