/** A refusal, with the form field it is about when there is one. */
export class FieldError extends Error {
  constructor(
    message: string,
    readonly field?: string,
  ) {
    super(message);
  }
}
