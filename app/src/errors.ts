// An error a route can show the user as it is, with the HTTP status it maps to.
export class ChatError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 = 400
  ) {
    super(message);
  }
}
