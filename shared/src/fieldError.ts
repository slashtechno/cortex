/** A refusal, with the form field it is about when there is one. */
export class FieldError extends Error {
  // Written out: Node runs Vite and strips types, which a parameter property does not allow.
  readonly field?: string;
  constructor(message: string, field?: string) {
    super(message);
    if (field !== undefined) this.field = field;
  }
}
